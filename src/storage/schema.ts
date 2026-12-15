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
