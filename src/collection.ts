import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Result } from "better-result";
import { Invalid, NotFound, StorageError, UnsupportedVersion } from "./errors.ts";
import type {
  Card,
  CardEdit,
  CardId,
  Deck,
  DeckId,
  DeckSummary,
  DueCard,
  MediaRef,
  Millis,
  NewCard,
  Rating,
  ReviewOutcome,
} from "./model.ts";
import * as scheduling from "./scheduling.ts";
import type { StoredState } from "./scheduling.ts";
import * as media from "./storage/media.ts";
import { migrate, SCHEMA_VERSION } from "./storage/schema.ts";
import { uuidv7 } from "./uuid.ts";

interface DeckRow {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
}

interface CardRow {
  id: string;
  deck_id: string;
  front: string;
  back: string;
  created_at: number;
  updated_at: number;
}

interface ScheduledCardRow extends CardRow {
  due_at: number | null;
  fsrs_state: string | null;
}

interface DeckSummaryRow extends DeckRow {
  total: number;
  new: number;
  due: number;
}

const DECK_COLUMNS = "id, name, created_at, updated_at";
const CARD_COLUMNS = "id, deck_id, front, back, created_at, updated_at";

function toDeck(row: DeckRow): Deck {
  return { id: row.id, name: row.name, createdAt: row.created_at, updatedAt: row.updated_at };
}

function toCard(row: CardRow): Card {
  return {
    id: row.id,
    deckId: row.deck_id,
    front: row.front,
    back: row.back,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * The card's scheduling state. A card without a stored state has never been answered; it starts from
 * its creation time.
 */
function stateOf(row: ScheduledCardRow): StoredState {
  return row.fsrs_state === null
    ? scheduling.initialState(row.created_at)
    : (JSON.parse(row.fsrs_state) as StoredState);
}

/** `answer` takes plain JavaScript values too, so the types are checked at runtime. */
function isRating(rating: unknown): rating is Rating {
  return rating === 1 || rating === 2 || rating === 3 || rating === 4;
}

function isDuration(durationMs: unknown): durationMs is number {
  return typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0;
}

/** Rule 5: non-empty after trimming. The value is stored as given. */
function isBlank(text: string): boolean {
  return text.trim().length === 0;
}

function deckNotFound(id: DeckId): NotFound {
  return new NotFound({ message: `deck ${id} not found` });
}

function cardNotFound(id: CardId): NotFound {
  return new NotFound({ message: `card ${id} not found` });
}

function storageError(action: string, cause: unknown): StorageError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new StorageError({ message: `${action}: ${detail}`, cause });
}

/**
 * One open collection: `dir/collection.sqlite` plus `dir/media/`.
 *
 * Behaviour is defined in `docs/contracts/core-api.md`. Every method is synchronous and returns a
 * `Result`; expected failures are `Err`, programming errors (including calls after `close`) throw.
 */
export class Collection {
  #db: DatabaseSync | null;
  /** Absolute path of `dir/media`. */
  readonly #mediaDir: string;

  private constructor(db: DatabaseSync, mediaDir: string) {
    this.#db = db;
    this.#mediaDir = mediaDir;
  }

  /** Opens the collection in `dir`, creating the database and media directory when missing. */
  static open(dir: string): Result<Collection, UnsupportedVersion | StorageError> {
    let db: DatabaseSync;
    try {
      mkdirSync(join(dir, "media"), { recursive: true });
      db = new DatabaseSync(join(dir, "collection.sqlite"), { enableForeignKeyConstraints: true });
    } catch (cause) {
      return Result.err(storageError(`cannot open collection in ${dir}`, cause));
    }
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      const found = migrate(db);
      if (found > SCHEMA_VERSION) {
        db.close();
        return Result.err(new UnsupportedVersion({ found, supported: SCHEMA_VERSION }));
      }
      return Result.ok(new Collection(db, resolve(dir, "media")));
    } catch (cause) {
      try {
        db.close();
      } catch {
        // The open error is the one worth reporting.
      }
      return Result.err(storageError(`cannot open collection in ${dir}`, cause));
    }
  }

  /** The open database handle; using a closed collection is a programming error. */
  #handle(): DatabaseSync {
    if (this.#db === null) throw new Error("Collection is closed");
    return this.#db;
  }

  /**
   * Runs `body` in a write transaction and turns SQLite failures into `StorageError`. An `Err`
   * returned by `body` rolls the transaction back.
   */
  #write<T, E>(action: string, body: (db: DatabaseSync) => Result<T, E>): Result<T, E | StorageError> {
    const db = this.#handle();
    let open = false;
    try {
      db.exec("BEGIN IMMEDIATE");
      open = true;
      const result = body(db);
      db.exec(result.isOk() ? "COMMIT" : "ROLLBACK");
      open = false;
      return result;
    } catch (cause) {
      if (open) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Report the original failure.
        }
      }
      return Result.err(storageError(action, cause));
    }
  }

  /** Runs a read and turns SQLite failures into `StorageError`. */
  #read<T, E>(action: string, body: (db: DatabaseSync) => Result<T, E>): Result<T, E | StorageError> {
    const db = this.#handle();
    try {
      return body(db);
    } catch (cause) {
      return Result.err(storageError(action, cause));
    }
  }

  #liveDeck(db: DatabaseSync, id: DeckId): DeckRow | undefined {
    return db.prepare(`SELECT ${DECK_COLUMNS} FROM decks WHERE id = ? AND deleted_at IS NULL`).get(id) as
      | DeckRow
      | undefined;
  }

  #liveCard(db: DatabaseSync, id: CardId): CardRow | undefined {
    return db.prepare(`SELECT ${CARD_COLUMNS} FROM cards WHERE id = ? AND deleted_at IS NULL`).get(id) as
      | CardRow
      | undefined;
  }

  /** Every live deck with its counts, oldest first. */
  listDecks(now: Millis): Result<DeckSummary[], StorageError> {
    return this.#read("cannot list decks", (db) => {
      const rows = db
        .prepare(
          `SELECT d.id, d.name, d.created_at, d.updated_at,
                  COUNT(c.id) AS total,
                  COUNT(c.id) FILTER (WHERE c.due_at IS NULL) AS new,
                  COUNT(c.id) FILTER (WHERE c.due_at <= :now) AS due
             FROM decks d
             LEFT JOIN cards c ON c.deck_id = d.id AND c.deleted_at IS NULL
            WHERE d.deleted_at IS NULL
            GROUP BY d.id
            ORDER BY d.created_at, d.id`,
        )
        .all({ now }) as unknown as DeckSummaryRow[];
      return Result.ok(
        rows.map((row) => ({ deck: toDeck(row), total: row.total, new: row.new, due: row.due })),
      );
    });
  }

  createDeck(name: string, now: Millis): Result<Deck, Invalid | StorageError> {
    return this.#write("cannot create deck", (db): Result<Deck, Invalid> => {
      if (isBlank(name)) return Result.err(new Invalid({ message: "deck name is empty" }));
      const deck: Deck = { id: uuidv7(now), name, createdAt: now, updatedAt: now };
      db.prepare("INSERT INTO decks (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)").run(
        deck.id,
        deck.name,
        deck.createdAt,
        deck.updatedAt,
      );
      return Result.ok(deck);
    });
  }

  renameDeck(id: DeckId, name: string, now: Millis): Result<Deck, NotFound | Invalid | StorageError> {
    return this.#write("cannot rename deck", (db): Result<Deck, NotFound | Invalid> => {
      const row = this.#liveDeck(db, id);
      if (row === undefined) return Result.err(deckNotFound(id));
      if (isBlank(name)) return Result.err(new Invalid({ message: "deck name is empty" }));
      db.prepare("UPDATE decks SET name = ?, updated_at = ? WHERE id = ?").run(name, now, id);
      return Result.ok({ ...toDeck(row), name, updatedAt: now });
    });
  }

  /** Tombstones the deck and its live cards. */
  deleteDeck(id: DeckId, now: Millis): Result<void, NotFound | StorageError> {
    return this.#write("cannot delete deck", (db): Result<void, NotFound> => {
      if (this.#liveDeck(db, id) === undefined) return Result.err(deckNotFound(id));
      db.prepare("UPDATE cards SET deleted_at = ?, updated_at = ? WHERE deck_id = ? AND deleted_at IS NULL").run(
        now,
        now,
        id,
      );
      db.prepare("UPDATE decks SET deleted_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
      return Result.ok();
    });
  }

  listCards(deckId: DeckId): Result<Card[], NotFound | StorageError> {
    return this.#read("cannot list cards", (db): Result<Card[], NotFound> => {
      if (this.#liveDeck(db, deckId) === undefined) return Result.err(deckNotFound(deckId));
      const rows = db
        .prepare(
          `SELECT ${CARD_COLUMNS} FROM cards
            WHERE deck_id = ? AND deleted_at IS NULL
            ORDER BY created_at, id`,
        )
        .all(deckId) as unknown as CardRow[];
      return Result.ok(rows.map(toCard));
    });
  }

  getCard(id: CardId): Result<Card, NotFound | StorageError> {
    return this.#read("cannot read card", (db): Result<Card, NotFound> => {
      const row = this.#liveCard(db, id);
      return row === undefined ? Result.err(cardNotFound(id)) : Result.ok(toCard(row));
    });
  }

  addCard(card: NewCard, now: Millis): Result<Card, NotFound | Invalid | StorageError> {
    return this.#write("cannot add card", (db): Result<Card, NotFound | Invalid> => {
      if (this.#liveDeck(db, card.deckId) === undefined) return Result.err(deckNotFound(card.deckId));
      if (isBlank(card.front)) return Result.err(new Invalid({ message: "card front is empty" }));
      const added: Card = {
        id: uuidv7(now),
        deckId: card.deckId,
        front: card.front,
        back: card.back,
        createdAt: now,
        updatedAt: now,
      };
      db.prepare(
        "INSERT INTO cards (id, deck_id, front, back, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(added.id, added.deckId, added.front, added.back, added.createdAt, added.updatedAt);
      return Result.ok(added);
    });
  }

  updateCard(id: CardId, edit: CardEdit, now: Millis): Result<Card, NotFound | Invalid | StorageError> {
    return this.#write("cannot update card", (db): Result<Card, NotFound | Invalid> => {
      const row = this.#liveCard(db, id);
      if (row === undefined) return Result.err(cardNotFound(id));
      if (edit.deckId !== undefined && this.#liveDeck(db, edit.deckId) === undefined) {
        return Result.err(deckNotFound(edit.deckId));
      }
      if (edit.front !== undefined && isBlank(edit.front)) {
        return Result.err(new Invalid({ message: "card front is empty" }));
      }
      const updated: Card = {
        ...toCard(row),
        deckId: edit.deckId ?? row.deck_id,
        front: edit.front ?? row.front,
        back: edit.back ?? row.back,
        updatedAt: now,
      };
      db.prepare("UPDATE cards SET deck_id = ?, front = ?, back = ?, updated_at = ? WHERE id = ?").run(
        updated.deckId,
        updated.front,
        updated.back,
        now,
        id,
      );
      return Result.ok(updated);
    });
  }

  deleteCard(id: CardId, now: Millis): Result<void, NotFound | StorageError> {
    return this.#write("cannot delete card", (db): Result<void, NotFound> => {
      if (this.#liveCard(db, id) === undefined) return Result.err(cardNotFound(id));
      db.prepare("UPDATE cards SET deleted_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
      return Result.ok();
    });
  }

  /**
   * The next card to study in `deckId`, or across all live decks when `deckId` is `null` (rule 8): due
   * reviewed cards first by `dueAt`, then new cards by `createdAt`; ties fall back to `createdAt`, then
   * `id`. Never writes.
   */
  nextDue(deckId: DeckId | null, now: Millis): Result<DueCard | null, NotFound | StorageError> {
    return this.#read("cannot find the next due card", (db): Result<DueCard | null, NotFound> => {
      if (deckId !== null && this.#liveDeck(db, deckId) === undefined) return Result.err(deckNotFound(deckId));
      // Cards of a deleted deck are tombstoned with it, so `deleted_at IS NULL` also excludes them.
      const inDeck = deckId === null ? "" : "AND deck_id = :deckId";
      const inDeckParams = deckId === null ? {} : { deckId };
      const due = db
        .prepare(
          `SELECT ${CARD_COLUMNS}, due_at, fsrs_state FROM cards
            WHERE deleted_at IS NULL AND due_at <= :now ${inDeck}
            ORDER BY due_at, created_at, id
            LIMIT 1`,
        )
        .get({ ...inDeckParams, now }) as ScheduledCardRow | undefined;
      const row =
        due ??
        (db
          .prepare(
            `SELECT ${CARD_COLUMNS}, due_at, fsrs_state FROM cards
              WHERE deleted_at IS NULL AND due_at IS NULL ${inDeck}
              ORDER BY created_at, id
              LIMIT 1`,
          )
          .get(inDeckParams) as ScheduledCardRow | undefined);
      if (row === undefined) return Result.ok(null);
      return Result.ok({
        card: toCard(row),
        isNew: row.due_at === null,
        nextDue: scheduling.preview(stateOf(row), now),
      });
    });
  }

  /**
   * Records a review of `cardId` at `now` (rule 9): appends one review log entry and stores the card's
   * new scheduling state and `dueAt`.
   */
  answer(
    cardId: CardId,
    rating: Rating,
    now: Millis,
    durationMs: number,
  ): Result<ReviewOutcome, NotFound | Invalid | StorageError> {
    return this.#write("cannot answer card", (db): Result<ReviewOutcome, NotFound | Invalid> => {
      const row = db
        .prepare(`SELECT ${CARD_COLUMNS}, due_at, fsrs_state FROM cards WHERE id = ? AND deleted_at IS NULL`)
        .get(cardId) as ScheduledCardRow | undefined;
      if (row === undefined) return Result.err(cardNotFound(cardId));
      if (!isRating(rating)) return Result.err(new Invalid({ message: `rating ${String(rating)} is not 1-4` }));
      if (!isDuration(durationMs)) {
        return Result.err(new Invalid({ message: `durationMs ${String(durationMs)} is not a finite number >= 0` }));
      }
      const next = scheduling.review(stateOf(row), rating, now);
      if (next === undefined) {
        return Result.err(new Invalid({ message: `now ${now} is earlier than the card's last review` }));
      }
      db.prepare("INSERT INTO review_log (card_id, rating, reviewed_at, duration_ms) VALUES (?, ?, ?, ?)").run(
        cardId,
        rating,
        now,
        durationMs,
      );
      db.prepare("UPDATE cards SET due_at = ?, fsrs_state = ?, updated_at = ? WHERE id = ?").run(
        next.dueAt,
        JSON.stringify(next),
        now,
        cardId,
      );
      return Result.ok({ cardId, rating, reviewedAt: now, dueAt: next.dueAt });
    });
  }

  /** Stores `bytes` as `media/<sha256>.<ext>` (rule 10). Identical bytes give the same reference. */
  addMedia(bytes: Uint8Array, ext: string): Result<MediaRef, Invalid | StorageError> {
    this.#handle();
    return media.addMedia(this.#mediaDir, bytes, ext);
  }

  /** Absolute path of a stored media file. */
  mediaPath(ref: MediaRef): Result<string, Invalid | NotFound | StorageError> {
    this.#handle();
    return media.mediaPath(this.#mediaDir, ref);
  }

  /** Releases the database handle. Any later call on this instance is a programming error. */
  close(): Result<void, StorageError> {
    const db = this.#handle();
    this.#db = null;
    try {
      db.close();
      return Result.ok();
    } catch (cause) {
      return Result.err(storageError("cannot close collection", cause));
    }
  }
}
