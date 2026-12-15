// PR3: scheduling (contract rules 8 and 9). Tests pass `now` explicitly and never read the clock.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, test } from "node:test";
import { DefaultScheduler } from "ts-fsrs";
import { Collection, Invalid, NotFound, Rating } from "kioku-core";
import type { CardId, DeckId, DueCard, NextDue } from "kioku-core";
import { DESIRED_RETENTION, replay, schedulerConfig } from "../src/scheduling.ts";
import type { ReviewEntry, StoredState } from "../src/scheduling.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kioku-scheduling-"));
  dirs.push(dir);
  return dir;
}

function open(dir: string): Collection {
  const result = Collection.open(dir);
  if (result.isErr()) assert.fail(`open failed: ${result.error.message}`);
  return result.value;
}

/** Unwraps an `Ok`, failing the test with the error otherwise. */
function ok<T>(result: { isOk(): boolean; value?: T; error?: { message: string } }): T {
  if (!result.isOk()) assert.fail(`expected Ok, got ${result.error?.message}`);
  return result.value as T;
}

function assertErr(result: { isErr(): boolean; error?: unknown }, kind: typeof NotFound | typeof Invalid): void {
  assert.ok(result.isErr(), "expected Err");
  assert.ok(kind.is(result.error), `expected ${kind.name}, got ${String(result.error)}`);
}

/** Runs `fn` against the raw SQLite file. A second connection can read while a `Collection` is open. */
function withRawDb<T>(dir: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(dir, "collection.sqlite"));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** The schema version and every row of every table, as one comparable string. */
function snapshot(dir: string): string {
  return withRawDb(dir, (db) => {
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all() as Array<{ name: string }>;
    assert.deepEqual(
      tables.map((table) => table.name),
      ["cards", "decks", "review_log"],
      "snapshot covers every table",
    );
    return JSON.stringify({
      version: db.prepare("PRAGMA user_version").get(),
      schema: db.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY type, name").all(),
      rows: tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]),
    });
  });
}

/**
 * Runs `fn` while a second connection holds the database's write lock (`BEGIN IMMEDIATE`). Reads still
 * work; any write `fn` causes fails once the collection's busy timeout runs out, so it surfaces as an
 * `Err` instead of a silent change.
 */
function withWriteLock<T>(dir: string, fn: () => T): T {
  return withRawDb(dir, (db) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      return fn();
    } finally {
      db.exec("ROLLBACK");
    }
  });
}

function logCount(dir: string, cardId: CardId): number {
  return withRawDb(
    dir,
    (db) => (db.prepare("SELECT COUNT(*) AS n FROM review_log WHERE card_id = ?").get(cardId) as { n: number }).n,
  );
}

function storedState(dir: string, cardId: CardId): { dueAt: number | null; state: StoredState | null } {
  return withRawDb(dir, (db) => {
    const row = db.prepare("SELECT due_at, fsrs_state FROM cards WHERE id = ?").get(cardId) as {
      due_at: number | null;
      fsrs_state: string | null;
    };
    return { dueAt: row.due_at, state: row.fsrs_state === null ? null : (JSON.parse(row.fsrs_state) as StoredState) };
  });
}

function replayFromLog(dir: string, cardId: CardId): StoredState {
  return withRawDb(dir, (db) => {
    const { created_at } = db.prepare("SELECT created_at FROM cards WHERE id = ?").get(cardId) as {
      created_at: number;
    };
    const log = db
      .prepare("SELECT rating, reviewed_at AS reviewedAt FROM review_log WHERE card_id = ? ORDER BY seq")
      .all(cardId) as unknown as ReviewEntry[];
    return replay(created_at, log);
  });
}

const MINUTE = 60_000;
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
const RATINGS = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as const;
const RATING_KEY = { 1: "again", 2: "hard", 3: "good", 4: "easy" } as const satisfies Record<number, keyof NextDue>;

function due(collection: Collection, deckId: DeckId | null, now: number): DueCard | null {
  return ok(collection.nextDue(deckId, now));
}

describe("nextDue order (rule 8)", () => {
  test("due reviewed cards come first by dueAt, then new cards by createdAt, in one deck and across decks", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deckA = ok(collection.createDeck("A", T0));
    const deckB = ok(collection.createDeck("B", T0));
    const a1 = ok(collection.addCard({ deckId: deckA.id, front: "a1", back: "" }, T0 + 10));
    const b1 = ok(collection.addCard({ deckId: deckB.id, front: "b1", back: "" }, T0 + 20));
    const a2 = ok(collection.addCard({ deckId: deckA.id, front: "a2", back: "" }, T0 + 30));
    const b2 = ok(collection.addCard({ deckId: deckB.id, front: "b2", back: "" }, T0 + 40));
    const a3 = ok(collection.addCard({ deckId: deckA.id, front: "a3", back: "" }, T0 + 50));

    // Only new cards: oldest createdAt first.
    assert.equal(due(collection, null, T0 + 100)?.card.id, a1.id);
    assert.equal(due(collection, deckB.id, T0 + 100)?.card.id, b1.id);
    assert.equal(due(collection, null, T0 + 100)?.isNew, true);

    // Again on a new card makes it due one minute later. a3 is answered first, so it is due first,
    // although it was created last; b2 is due after it.
    const a3Due = ok(collection.answer(a3.id, Rating.Again, T0 + 1_000, 0)).dueAt;
    const b2Due = ok(collection.answer(b2.id, Rating.Again, T0 + 2_000, 0)).dueAt;
    const a2Due = ok(collection.answer(a2.id, Rating.Again, T0 + 3_000, 0)).dueAt;
    assert.deepEqual([a3Due, b2Due, a2Due], [T0 + 1_000 + MINUTE, T0 + 2_000 + MINUTE, T0 + 3_000 + MINUTE]);

    // Before any reviewed card is due, new cards are returned, and the reviewed ones are not.
    assert.equal(due(collection, null, a3Due - 1)?.card.id, a1.id);
    assert.equal(due(collection, deckA.id, a3Due - 1)?.card.id, a1.id);
    assert.equal(due(collection, deckB.id, a3Due - 1)?.card.id, b1.id);

    // At dueAt the card is due (dueAt <= now) and comes before every new card.
    const first = due(collection, null, a3Due);
    assert.equal(first?.card.id, a3.id);
    assert.equal(first?.isNew, false);
    assert.equal(due(collection, deckB.id, a3Due)?.card.id, b1.id, "deck B has no due card yet");

    // Once all three are due: earliest dueAt first, across decks and within each deck.
    const later = a2Due + 1;
    assert.equal(due(collection, null, later)?.card.id, a3.id);
    assert.equal(due(collection, deckA.id, later)?.card.id, a3.id);
    assert.equal(due(collection, deckB.id, later)?.card.id, b2.id);
    ok(collection.answer(a3.id, Rating.Good, later, 0));
    assert.equal(due(collection, null, later)?.card.id, b2.id);
    assert.equal(due(collection, deckA.id, later)?.card.id, a2.id);
    ok(collection.answer(b2.id, Rating.Good, later, 0));
    assert.equal(due(collection, deckB.id, later)?.card.id, b1.id, "deck B falls back to its new card");
    ok(collection.close());
  });

  test("returns null when there is nothing to study, and never returns not-yet-due or deleted cards", () => {
    const collection = open(tempDir());
    assert.equal(due(collection, null, T0), null, "empty collection");
    const deck = ok(collection.createDeck("Deck", T0));
    assert.equal(due(collection, deck.id, T0), null, "empty deck");

    const reviewed = ok(collection.addCard({ deckId: deck.id, front: "reviewed", back: "" }, T0));
    const outcome = ok(collection.answer(reviewed.id, Rating.Easy, T0, 0));
    assert.ok(outcome.dueAt > T0 + DAY);
    assert.equal(due(collection, deck.id, outcome.dueAt - 1), null, "reviewed, not yet due");
    assert.equal(due(collection, null, outcome.dueAt - 1), null);
    assert.equal(due(collection, deck.id, outcome.dueAt)?.card.id, reviewed.id);

    const deleted = ok(collection.addCard({ deckId: deck.id, front: "deleted", back: "" }, T0 + 1));
    ok(collection.deleteCard(deleted.id, T0 + 2));
    assert.equal(due(collection, deck.id, T0 + 3), null, "a deleted new card is not returned");
    ok(collection.deleteCard(reviewed.id, T0 + 4));
    assert.equal(due(collection, null, outcome.dueAt + DAY), null, "a deleted reviewed card is not returned");
    ok(collection.close());
  });

  test("cards of a deleted deck are not returned, and a deleted or nonexistent deck is NotFound", () => {
    const collection = open(tempDir());
    const kept = ok(collection.createDeck("Kept", T0));
    const gone = ok(collection.createDeck("Gone", T0));
    const goneCard = ok(collection.addCard({ deckId: gone.id, front: "gone", back: "" }, T0));
    const keptCard = ok(collection.addCard({ deckId: kept.id, front: "kept", back: "" }, T0 + 1));
    ok(collection.deleteDeck(gone.id, T0 + 2));
    assert.equal(due(collection, null, T0 + 3)?.card.id, keptCard.id);
    assert.notEqual(due(collection, null, T0 + 3)?.card.id, goneCard.id);
    assertErr(collection.nextDue(gone.id, T0 + 3), NotFound);
    assertErr(collection.nextDue("01890000-0000-7000-8000-000000000000", T0 + 3), NotFound);
    ok(collection.close());
  });
});

describe("nextDue never writes (rule 8)", () => {
  test("the database is unchanged by nextDue on new, due and not-yet-due cards", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", T0));
    const reviewed = ok(collection.addCard({ deckId: deck.id, front: "reviewed", back: "" }, T0));
    ok(collection.addCard({ deckId: deck.id, front: "new", back: "" }, T0 + 1));
    const dueAt = ok(collection.answer(reviewed.id, Rating.Good, T0 + 2, 1_500)).dueAt;

    const before = snapshot(dir);
    withWriteLock(dir, () => {
      for (const now of [T0 + 3, dueAt, dueAt + 30 * DAY]) {
        ok(collection.nextDue(null, now));
        ok(collection.nextDue(deck.id, now));
      }
    });
    assert.equal(snapshot(dir), before);
    assert.equal(logCount(dir, reviewed.id), 1);
    ok(collection.close());
  });
});

describe("NextDue matches answer (rule 8)", () => {
  /** A fresh collection whose only card has been answered with `history`, one day apart. */
  function scenario(history: readonly Rating[]): { collection: Collection; deckId: DeckId; cardId: CardId; now: number } {
    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", T0));
    const card = ok(collection.addCard({ deckId: deck.id, front: "card", back: "" }, T0));
    let now = T0 + MINUTE;
    for (const rating of history) {
      const dueAt = ok(collection.answer(card.id, rating, now, 0)).dueAt;
      now = Math.max(dueAt, now + DAY);
    }
    return { collection, deckId: deck.id, cardId: card.id, now };
  }

  const histories: Array<[string, Rating[]]> = [
    ["a new card", []],
    ["a learning card", [Rating.Good]],
    ["a review card", [Rating.Good, Rating.Good, Rating.Easy]],
    ["a relearning card", [Rating.Good, Rating.Good, Rating.Again]],
  ];

  for (const [name, history] of histories) {
    test(`each of the four times equals answer's dueAt for ${name}`, () => {
      for (const rating of RATINGS) {
        const { collection, deckId, cardId, now } = scenario(history);
        const next = due(collection, deckId, now);
        assert.equal(next?.card.id, cardId);
        assert.equal(next?.isNew, history.length === 0);
        const outcome = ok(collection.answer(cardId, rating, now, 0));
        assert.equal(outcome.dueAt, next?.nextDue[RATING_KEY[rating]], `rating ${rating}`);
        assert.deepEqual(outcome, { cardId, rating, reviewedAt: now, dueAt: outcome.dueAt });
        ok(collection.close());
      }
    });
  }
});

/** mulberry32: a small seeded PRNG, so the random sequence is the same on every run. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("answer state equals review log replay (rule 9)", () => {
  test("random ratings over many cards and rounds (seed 20261216)", () => {
    const random = seededRandom(20261216);
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", T0));
    const cards = Array.from({ length: 6 }, (_, i) =>
      ok(collection.addCard({ deckId: deck.id, front: `card ${i}`, back: "" }, T0 + i)),
    );
    const answered = new Map<CardId, number>();
    let now = T0 + DAY;
    for (let step = 0; step < 150; step++) {
      // Time only moves forward; sometimes several reviews share one `now`, sometimes days pass.
      const roll = random();
      now += roll < 0.2 ? 0 : roll < 0.6 ? Math.floor(random() * 20 * MINUTE) : Math.floor(random() * 40 * DAY);
      const card = cards[Math.floor(random() * cards.length)]!;
      const rating = RATINGS[Math.floor(random() * RATINGS.length)]!;
      const outcome = ok(collection.answer(card.id, rating, now, Math.floor(random() * 30_000)));
      answered.set(card.id, (answered.get(card.id) ?? 0) + 1);

      const stored = storedState(dir, card.id);
      assert.deepEqual(stored.state, replayFromLog(dir, card.id), `step ${step}`);
      assert.equal(stored.dueAt, outcome.dueAt, `step ${step}: due_at`);
      assert.equal(stored.state?.dueAt, outcome.dueAt, `step ${step}: state dueAt`);
    }
    for (const card of cards) {
      assert.equal(logCount(dir, card.id), answered.get(card.id) ?? 0);
      if (answered.has(card.id)) assert.deepEqual(storedState(dir, card.id).state, replayFromLog(dir, card.id));
    }
    assert.ok(answered.size === cards.length, "every card was answered at least once");
    ok(collection.close());
  });

  test("the review log is append-only", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", T0));
    const card = ok(collection.addCard({ deckId: deck.id, front: "card", back: "" }, T0));
    ok(collection.answer(card.id, Rating.Good, T0, 0));
    ok(collection.close());
    withRawDb(dir, (db) => {
      assert.throws(() => db.exec("UPDATE review_log SET rating = 1"), /append-only/);
      assert.throws(() => db.exec("DELETE FROM review_log"), /append-only/);
      // REPLACE deletes the conflicting row without firing the delete trigger; the insert trigger stops it.
      assert.throws(
        () => db.exec("INSERT OR REPLACE INTO review_log SELECT seq, card_id, 4, reviewed_at, duration_ms FROM review_log"),
        /append-only/,
      );
      assert.throws(
        () =>
          db.exec(
            `INSERT INTO review_log SELECT seq, card_id, 4, reviewed_at, duration_ms FROM review_log WHERE true
             ON CONFLICT (seq) DO UPDATE SET rating = excluded.rating`,
          ),
        /append-only/,
      );
      assert.deepEqual(
        db.prepare("SELECT rating FROM review_log").all().map((row) => row.rating),
        [Rating.Good],
      );
    });
    // Appending still works.
    const reopened = open(dir);
    ok(reopened.answer(card.id, Rating.Hard, T0 + DAY, 0));
    ok(reopened.close());
    assert.equal(logCount(dir, card.id), 2);
  });
});

describe("answer on deleted cards (rules 3 and 4)", () => {
  test("a deleted card, a card deleted with its deck and a nonexistent card are NotFound and log nothing", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", T0));
    const other = ok(collection.createDeck("Other", T0));
    const deleted = ok(collection.addCard({ deckId: deck.id, front: "deleted", back: "" }, T0));
    const withDeck = ok(collection.addCard({ deckId: other.id, front: "with deck", back: "" }, T0));
    ok(collection.answer(withDeck.id, Rating.Good, T0 + 1, 0));
    ok(collection.deleteCard(deleted.id, T0 + 2));
    ok(collection.deleteDeck(other.id, T0 + 3));

    const before = snapshot(dir);
    assertErr(collection.answer(deleted.id, Rating.Good, T0 + 4, 0), NotFound);
    assertErr(collection.answer(withDeck.id, Rating.Good, T0 + 4, 0), NotFound);
    assertErr(collection.answer("01890000-0000-7000-8000-000000000000", Rating.Good, T0 + 4, 0), NotFound);
    assert.equal(snapshot(dir), before);
    assert.equal(logCount(dir, deleted.id), 0);
    assert.equal(logCount(dir, withDeck.id), 1);
    ok(collection.close());
  });
});

describe("desired retention 0.9 and default FSRS-6 parameters (rule 8)", () => {
  /** Answers a fixed sequence through ts-fsrs's own FSRS-6 preset and returns each dueAt. */
  async function reference(desiredRetention: number, sequence: ReadonlyArray<[Rating, number]>): Promise<number[]> {
    const scheduler = await DefaultScheduler({ version: "FSRS-6", desiredRetention });
    let card = scheduler.newCard({ now: new Date(T0) });
    return sequence.map(([grade, at]) => {
      card = scheduler.review({ card, grade, now: new Date(at) }).card;
      return card.dueAt.getTime();
    });
  }

  test("the scheduler config is ts-fsrs's FSRS-6 preset with desiredRetention 0.9", async () => {
    const preset = await DefaultScheduler({ version: "FSRS-6", desiredRetention: 0.9 });
    const { enableFuzz, ...presetWithoutFuzz } = preset.config;
    assert.equal(enableFuzz, false, "the preset has fuzz off, so leaving the fuzz middleware out changes nothing");
    assert.deepEqual(schedulerConfig, presetWithoutFuzz);
    assert.equal(DESIRED_RETENTION, 0.9);
    assert.deepEqual(schedulerConfig.desiredRetention, { 1: 0.9, 2: 0.9, 3: 0.9, 4: 0.9 });
  });

  test("answer's due times equal the 0.9 preset and differ from other retentions", async () => {
    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", T0));
    const card = ok(collection.addCard({ deckId: deck.id, front: "card", back: "" }, T0));
    const ratings = [Rating.Good, Rating.Good, Rating.Good, Rating.Hard, Rating.Again, Rating.Good, Rating.Easy];
    const sequence: Array<[Rating, number]> = [];
    const actual: number[] = [];
    let now = T0 + MINUTE;
    for (const rating of ratings) {
      sequence.push([rating, now]);
      const dueAt = ok(collection.answer(card.id, rating, now, 0)).dueAt;
      actual.push(dueAt);
      now = Math.max(dueAt, now + MINUTE);
    }
    ok(collection.close());

    assert.deepEqual(actual, await reference(0.9, sequence));
    assert.notDeepEqual(actual, await reference(0.8, sequence));
    assert.notDeepEqual(actual, await reference(0.95, sequence));
  });
});

describe("DeckSummary follows answer", () => {
  test("answering moves a card from new to reviewed, and due follows now", () => {
    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", T0));
    const first = ok(collection.addCard({ deckId: deck.id, front: "first", back: "" }, T0));
    ok(collection.addCard({ deckId: deck.id, front: "second", back: "" }, T0 + 1));
    const counts = (now: number) => {
      const summary = ok(collection.listDecks(now))[0]!;
      return [summary.total, summary.new, summary.due];
    };
    assert.deepEqual(counts(T0 + 2), [2, 2, 0]);

    const dueAt = ok(collection.answer(first.id, Rating.Good, T0 + 2, 0)).dueAt;
    assert.deepEqual(counts(dueAt - 1), [2, 1, 0], "reviewed, not yet due");
    assert.deepEqual(counts(dueAt), [2, 1, 1], "due at dueAt");

    const nextDueAt = ok(collection.answer(first.id, Rating.Good, dueAt, 0)).dueAt;
    assert.ok(nextDueAt > dueAt);
    assert.deepEqual(counts(dueAt), [2, 1, 0], "answering a due card pushes it out of due");
    assert.deepEqual(counts(nextDueAt), [2, 1, 1]);
    ok(collection.close());
  });
});

describe("answer validation", () => {
  test("a rating outside 1-4 or a bad durationMs is Invalid and writes nothing", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", T0));
    const card = ok(collection.addCard({ deckId: deck.id, front: "card", back: "" }, T0));
    const before = snapshot(dir);
    // Plain JavaScript callers can pass anything; the casts stand in for them.
    for (const rating of [0, 5, 2.5, -1, Number.NaN, "3", null] as unknown as Rating[]) {
      assertErr(collection.answer(card.id, rating, T0 + 1, 0), Invalid);
    }
    for (const durationMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, "10", null] as unknown as number[]) {
      assertErr(collection.answer(card.id, Rating.Good, T0 + 1, durationMs), Invalid);
    }
    assert.equal(snapshot(dir), before);
    ok(collection.answer(card.id, Rating.Good, T0 + 1, 0.5));
    assert.equal(logCount(dir, card.id), 1, "0 and fractional durations are accepted");
    ok(collection.close());
  });

  test("answering at a now earlier than the card's last review is Invalid and writes nothing", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", T0));
    const card = ok(collection.addCard({ deckId: deck.id, front: "card", back: "" }, T0));
    ok(collection.answer(card.id, Rating.Good, T0 + DAY, 0));
    const before = snapshot(dir);
    assertErr(collection.answer(card.id, Rating.Good, T0 + DAY - 1, 0), Invalid);
    assert.equal(snapshot(dir), before);
    ok(collection.answer(card.id, Rating.Good, T0 + DAY, 0));
    ok(collection.close());
  });

  test("after close both methods throw, before any input is checked", () => {
    const collection = open(tempDir());
    ok(collection.close());
    const missing = "01890000-0000-7000-8000-000000000000";
    assert.throws(() => collection.nextDue(null, T0), /closed/);
    assert.throws(() => collection.nextDue(missing, T0), /closed/);
    assert.throws(() => collection.answer(missing, Rating.Good, T0, 0), /closed/);
    assert.throws(() => collection.answer(missing, 9 as Rating, T0, -1), /closed/);
  });
});

describe("determinism", () => {
  test("scheduling never reads the clock", (t) => {
    const fail = () => assert.fail("the core read the clock");
    t.mock.method(Date, "now", fail);
    t.mock.method(performance, "now", fail);
    const RealDate = Date;
    // `new Date()` without arguments reads the clock; with a timestamp it does not.
    class NoClockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) fail();
        super(...(args as [number]));
      }
    }
    t.mock.property(globalThis, "Date", NoClockDate as DateConstructor);

    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", T0));
    const card = ok(collection.addCard({ deckId: deck.id, front: "card", back: "" }, T0));
    let now = T0;
    for (const rating of [Rating.Good, Rating.Again, Rating.Good, Rating.Easy]) {
      ok(collection.nextDue(null, now));
      now = Math.max(ok(collection.answer(card.id, rating, now, 0)).dueAt, now + MINUTE);
    }
    ok(collection.close());
  });
});

describe("time 0 and whole-day shifts", () => {
  /**
   * Creates a card at `base` and answers each step at `base + offset`, returning each dueAt minus `base`.
   * When the card is due, nextDue's prediction is checked against the answer too.
   */
  function run(base: number, steps: ReadonlyArray<[Rating, number]>): { relative: number[]; dir: string; cardId: CardId } {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", base));
    const card = ok(collection.addCard({ deckId: deck.id, front: "card", back: "" }, base));
    const relative: number[] = [];
    for (const [rating, offset] of steps) {
      const now = base + offset;
      const next = due(collection, deck.id, now);
      const dueAt = ok(collection.answer(card.id, rating, now, 0)).dueAt;
      if (next !== null) assert.equal(dueAt, next.nextDue[RATING_KEY[rating]], `nextDue matches answer at ${offset}`);
      relative.push(dueAt - base);
    }
    ok(collection.close());
    return { relative, dir, cardId: card.id };
  }

  const HOUR = 60 * MINUTE;
  // Reviews at 0 itself, and on both sides of UTC midnight (23:55 and 00:05 are one calendar day apart),
  // so a shift that is not a whole number of days would change the elapsed days FSRS sees.
  const steps: Array<[Rating, number]> = [
    [Rating.Good, 0],
    [Rating.Good, 10 * MINUTE],
    [Rating.Good, 23 * HOUR + 55 * MINUTE],
    [Rating.Good, DAY + 5 * MINUTE],
    [Rating.Again, 5 * DAY + 23 * HOUR + 59 * MINUTE],
    [Rating.Good, 6 * DAY + 1 * MINUTE],
    [Rating.Easy, 20 * DAY + 12 * HOUR],
    [Rating.Hard, 90 * DAY],
  ];

  test("a card created and reviewed at time 0 schedules, replays and matches nextDue", () => {
    const { relative, dir, cardId } = run(0, steps);
    assert.equal(relative[0], 10 * MINUTE, "Good on a new card: the 10 minute learning step from 0");
    assert.deepEqual(storedState(dir, cardId).state, replayFromLog(dir, cardId));
    const first = withRawDb(dir, (db) => db.prepare("SELECT reviewed_at FROM review_log ORDER BY seq LIMIT 1").get());
    assert.equal(first?.reviewed_at, 0);
  });

  test("a new card created at 0 is studied, and answered, at a later now", () => {
    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", 0));
    const zero = ok(collection.addCard({ deckId: deck.id, front: "zero", back: "" }, 0));
    ok(collection.addCard({ deckId: deck.id, front: "later", back: "" }, 1));
    const next = due(collection, null, 100);
    assert.equal(next?.card.id, zero.id);
    assert.equal(ok(collection.answer(zero.id, Rating.Good, 100, 0)).dueAt, next?.nextDue.good);
    ok(collection.close());
  });

  test("shifting every time by whole days shifts every result by the same amount", async () => {
    // A UTC day boundary, so base 0 and these bases put each review at the same time of day.
    const aligned = Math.floor(T0 / DAY) * DAY;
    const atZero = run(0, steps).relative;
    for (const base of [DAY, 7 * DAY, aligned]) {
      assert.deepEqual(run(base, steps).relative, atZero, `base ${base}`);
    }
    // And the results at 0 are ts-fsrs's own FSRS-6 preset, run where 0 is not involved.
    const preset = await DefaultScheduler({ version: "FSRS-6", desiredRetention: 0.9 });
    let card = preset.newCard({ now: new Date(aligned) });
    const expected = steps.map(([grade, offset]) => {
      card = preset.review({ card, grade, now: new Date(aligned + offset) }).card;
      return card.dueAt.getTime() - aligned;
    });
    assert.deepEqual(atZero, expected);
  });
});

describe("persistence and migration (rule 6)", () => {
  test("scheduling state and the review log survive close and reopen", () => {
    const dir = tempDir();
    const first = open(dir);
    const deck = ok(first.createDeck("Deck", T0));
    const card = ok(first.addCard({ deckId: deck.id, front: "card", back: "" }, T0));
    const a = ok(first.answer(card.id, Rating.Good, T0 + 1, 100));
    const b = ok(first.answer(card.id, Rating.Good, a.dueAt, 200));
    const prediction = ok(first.nextDue(deck.id, b.dueAt));
    const before = snapshot(dir);
    ok(first.close());

    const second = open(dir);
    assert.equal(snapshot(dir), before);
    assert.deepEqual(ok(second.nextDue(deck.id, b.dueAt)), prediction);
    assert.equal(logCount(dir, card.id), 2);
    assert.deepEqual(storedState(dir, card.id).state, replayFromLog(dir, card.id));
    const c = ok(second.answer(card.id, Rating.Good, b.dueAt, 300));
    assert.equal(c.dueAt, prediction?.nextDue.good);
    assert.equal(ok(second.getCard(card.id)).updatedAt, b.dueAt, "answer sets updatedAt (rule 2)");
    ok(second.close());
  });

  test("a version 1 database migrates to version 2 and keeps its data", () => {
    const dir = tempDir();
    ok(open(dir).close()); // creates `media/`
    rmSync(join(dir, "collection.sqlite"));
    // The schema as PR1 shipped it (migration 1), frozen here.
    withRawDb(dir, (db) => {
      db.exec(`
        CREATE TABLE decks (
          id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL, deleted_at INTEGER
        ) STRICT;
        CREATE TABLE cards (
          id TEXT PRIMARY KEY NOT NULL, deck_id TEXT NOT NULL REFERENCES decks (id), front TEXT NOT NULL,
          back TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER,
          due_at INTEGER
        ) STRICT;
        CREATE INDEX cards_live_by_deck ON cards (deck_id, created_at, id) WHERE deleted_at IS NULL;
        INSERT INTO decks VALUES ('01890000-0000-7000-8000-00000000000d', 'Old', 1, 1, NULL);
        INSERT INTO cards VALUES
          ('01890000-0000-7000-8000-00000000000c', '01890000-0000-7000-8000-00000000000d', 'old', '', 2, 2, NULL, NULL);
        PRAGMA user_version = 1;
      `);
    });

    const collection = open(dir);
    assert.equal(
      withRawDb(dir, (db) => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version),
      2,
    );
    const deckId = "01890000-0000-7000-8000-00000000000d";
    const cardId = "01890000-0000-7000-8000-00000000000c";
    assert.deepEqual(
      ok(collection.listCards(deckId)).map((card) => [card.id, card.front, card.createdAt]),
      [[cardId, "old", 2]],
    );
    const next = due(collection, deckId, T0);
    assert.equal(next?.isNew, true);
    const outcome = ok(collection.answer(cardId, Rating.Good, T0, 0));
    assert.equal(outcome.dueAt, next?.nextDue.good);
    assert.deepEqual(storedState(dir, cardId).state, replayFromLog(dir, cardId));
    ok(collection.close());
  });
});
