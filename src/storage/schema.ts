import type { DatabaseSync } from "node:sqlite";

/**
 * Schema migrations, applied in order. The schema version is SQLite's `PRAGMA user_version`: a
 * database at version `n` has had the first `n` migrations applied. Later PRs append migrations;
 * an applied migration is never edited.
 */
const MIGRATIONS: readonly string[] = [
  // 1: decks and cards with tombstones.
  //
  // `cards.due_at` is the card's scheduling summary that `DeckSummary` counts read: NULL means the
  // card has never been reviewed (it counts as `new`); otherwise it is the time the card is next due.
  // The full FSRS state and the append-only review log are added by the scheduling PR as migration 2;
  // that PR keeps `due_at` in step with them.
  `
  CREATE TABLE decks (
    id         TEXT PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  ) STRICT;

  CREATE TABLE cards (
    id         TEXT PRIMARY KEY NOT NULL,
    deck_id    TEXT NOT NULL REFERENCES decks (id),
    front      TEXT NOT NULL,
    back       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    due_at     INTEGER
  ) STRICT;

  CREATE INDEX cards_live_by_deck ON cards (deck_id, created_at, id) WHERE deleted_at IS NULL;
  `,
  // 2: FSRS scheduling state and the append-only review log.
  //
  // `cards.fsrs_state` is the card's ts-fsrs state as JSON (times as Unix ms), NULL until the first
  // review. It is a cache of replaying the card's `review_log` (rule 9); `answer` writes it together with
  // `due_at`, which stays the column counts and `nextDue` query. `review_log.seq` orders a card's
  // reviews for replay, because several reviews can share one `reviewed_at`. Triggers make the log
  // append-only (rule 3); the insert trigger stops `INSERT OR REPLACE` from overwriting an entry.
  `
  ALTER TABLE cards ADD COLUMN fsrs_state TEXT CHECK (fsrs_state IS NULL OR json_valid(fsrs_state));

  CREATE INDEX cards_live_by_due ON cards (due_at, created_at, id) WHERE deleted_at IS NULL;

  CREATE TABLE review_log (
    seq         INTEGER PRIMARY KEY,
    card_id     TEXT NOT NULL REFERENCES cards (id),
    rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
    reviewed_at INTEGER NOT NULL,
    duration_ms REAL NOT NULL CHECK (duration_ms >= 0)
  ) STRICT;

  CREATE INDEX review_log_by_card ON review_log (card_id, seq);

  CREATE TRIGGER review_log_no_replace BEFORE INSERT ON review_log
  WHEN EXISTS (SELECT 1 FROM review_log WHERE seq = NEW.seq)
  BEGIN
    SELECT RAISE(ABORT, 'review_log is append-only');
  END;

  CREATE TRIGGER review_log_no_update BEFORE UPDATE ON review_log
  BEGIN
    SELECT RAISE(ABORT, 'review_log is append-only');
  END;

  CREATE TRIGGER review_log_no_delete BEFORE DELETE ON review_log
  BEGIN
    SELECT RAISE(ABORT, 'review_log is append-only');
  END;
  `,
];

/** The schema version this code reads and writes. */
export const SCHEMA_VERSION = MIGRATIONS.length;

function schemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version;
}

/**
 * Brings the database up to `SCHEMA_VERSION` inside one write transaction, so two processes opening
 * the same new directory cannot both migrate it. Returns the version found before migrating; when
 * it is newer than `SCHEMA_VERSION`, nothing is changed and the caller reports it.
 */
export function migrate(db: DatabaseSync): number {
  db.exec("BEGIN IMMEDIATE");
  try {
    const found = schemaVersion(db);
    for (let version = found; version < SCHEMA_VERSION; version++) {
      db.exec(MIGRATIONS[version]!);
    }
    if (found < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec("COMMIT");
    return found;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
