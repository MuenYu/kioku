// PR1: storage (contract rules 1–7). Tests pass `now` explicitly and never read the clock.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, test } from "node:test";
import { Collection, Invalid, NotFound, UnsupportedVersion } from "kioku-core";
import type { Card, DeckSummary } from "kioku-core";
import { SCHEMA_VERSION } from "../src/storage/schema.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kioku-storage-"));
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

/** Runs `fn` against the raw SQLite file while no `Collection` holds it. */
function withRawDb<T>(dir: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(dir, "collection.sqlite"));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function userVersion(dir: string): number {
  return withRawDb(dir, (db) => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
}

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function uuidMillis(id: string): number {
  return Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
}

describe("open and close (rule 6)", () => {
  test("an empty directory is created and opened, and opening it again works", () => {
    const dir = join(tempDir(), "nested", "collection");
    const first = open(dir);
    assert.ok(statSync(join(dir, "collection.sqlite")).isFile());
    assert.ok(statSync(join(dir, "media")).isDirectory());
    ok(first.close());

    const second = open(dir);
    assert.deepEqual(ok(second.listDecks(0)), []);
    ok(second.close());

    const third = open(dir);
    ok(third.close());
    assert.equal(userVersion(dir), SCHEMA_VERSION);
  });

  test("a missing media directory is recreated on open", () => {
    const dir = tempDir();
    ok(open(dir).close());
    rmSync(join(dir, "media"), { recursive: true });
    ok(open(dir).close());
    assert.ok(existsSync(join(dir, "media")));
  });

  test("a database with a newer schema version returns UnsupportedVersion and is left unchanged", () => {
    const dir = tempDir();
    ok(open(dir).close());
    const newer = SCHEMA_VERSION + 1;
    withRawDb(dir, (db) => db.exec(`PRAGMA user_version = ${newer}`));

    const result = Collection.open(dir);
    assert.ok(result.isErr());
    assert.ok(UnsupportedVersion.is(result.error));
    assert.equal(result.error.found, newer);
    assert.equal(result.error.supported, SCHEMA_VERSION);
    assert.equal(userVersion(dir), newer);
  });

  test("using a collection after close is a programming error and throws", () => {
    const collection = open(tempDir());
    ok(collection.close());
    const missing = "01890000-0000-7000-8000-000000000000";
    // Inputs that would otherwise be Invalid or NotFound: the closed check comes first.
    const calls: Array<[string, () => unknown]> = [
      ["listDecks", () => collection.listDecks(0)],
      ["createDeck", () => collection.createDeck("x", 0)],
      ["createDeck blank", () => collection.createDeck(" ", 0)],
      ["renameDeck blank", () => collection.renameDeck(missing, " ", 0)],
      ["deleteDeck", () => collection.deleteDeck(missing, 0)],
      ["listCards", () => collection.listCards(missing)],
      ["getCard", () => collection.getCard(missing)],
      ["addCard blank", () => collection.addCard({ deckId: missing, front: " ", back: "" }, 0)],
      ["updateCard blank", () => collection.updateCard(missing, { front: " " }, 0)],
      ["deleteCard", () => collection.deleteCard(missing, 0)],
      ["close", () => collection.close()],
    ];
    for (const [name, call] of calls) assert.throws(call, /closed/, name);
  });

  test("closing and reopening keeps decks, cards and tombstones intact", () => {
    const dir = tempDir();
    const before = open(dir);
    const kept = ok(before.createDeck("Kept", 10));
    const gone = ok(before.createDeck("Gone", 11));
    const a = ok(before.addCard({ deckId: kept.id, front: "a", back: "A" }, 20));
    const b = ok(before.addCard({ deckId: kept.id, front: "b", back: "B" }, 21));
    const c = ok(before.addCard({ deckId: gone.id, front: "c", back: "C" }, 22));
    ok(before.renameDeck(kept.id, "Kept renamed", 30));
    ok(before.updateCard(a.id, { back: "A2" }, 31));
    ok(before.deleteCard(b.id, 40));
    ok(before.deleteDeck(gone.id, 41));

    const snapshot = (collection: Collection) => ({
      decks: ok(collection.listDecks(1000)),
      cards: ok(collection.listCards(kept.id)),
      a: ok(collection.getCard(a.id)),
    });
    const expected = snapshot(before);
    ok(before.close());
    const rawBefore = withRawDb(dir, rawRows);

    const after = open(dir);
    assert.deepEqual(snapshot(after), expected);
    assert.equal(expected.decks.length, 1);
    assert.deepEqual(expected.a, { ...a, back: "A2", updatedAt: 31 });
    assertErr(after.getCard(b.id), NotFound);
    assertErr(after.getCard(c.id), NotFound);
    assertErr(after.listCards(gone.id), NotFound);
    ok(after.close());
    assert.deepEqual(withRawDb(dir, rawRows), rawBefore);
    assert.deepEqual(
      rawBefore.cards.map((row) => [row.id, row.deleted_at]),
      [
        [a.id, null],
        [b.id, 40],
        [c.id, 41],
      ],
    );
  });
});

function rawRows(db: DatabaseSync) {
  return {
    decks: db.prepare("SELECT * FROM decks ORDER BY created_at").all() as Record<string, unknown>[],
    cards: db.prepare("SELECT * FROM cards ORDER BY created_at").all() as Record<string, unknown>[],
  };
}

describe("validation (rule 5)", () => {
  test("blank deck names and card fronts are Invalid and write nothing", () => {
    const collection = open(tempDir());
    for (const blank of ["", " ", "\t\n "]) {
      assertErr(collection.createDeck(blank, 1), Invalid);
    }
    assert.deepEqual(ok(collection.listDecks(1)), []);

    const deck = ok(collection.createDeck("Deck", 2));
    assertErr(collection.renameDeck(deck.id, "  ", 3), Invalid);
    assert.deepEqual(ok(collection.listDecks(3))[0]?.deck, deck);

    assertErr(collection.addCard({ deckId: deck.id, front: " \n", back: "back" }, 4), Invalid);
    assert.deepEqual(ok(collection.listCards(deck.id)), []);

    const card = ok(collection.addCard({ deckId: deck.id, front: "front", back: "" }, 5));
    assert.equal(card.back, "", "an empty back is allowed");
    assertErr(collection.updateCard(card.id, { front: "   " }, 6), Invalid);
    assert.deepEqual(ok(collection.getCard(card.id)), card);
    ok(collection.close());
  });

  test("duplicate deck names are allowed and names are stored as given", () => {
    const collection = open(tempDir());
    const first = ok(collection.createDeck("Same", 1));
    const second = ok(collection.createDeck("Same", 2));
    const padded = ok(collection.createDeck("  Padded  ", 3));
    assert.notEqual(first.id, second.id);
    assert.equal(padded.name, "  Padded  ");
    assert.deepEqual(
      ok(collection.listDecks(3)).map((s) => s.deck.name),
      ["Same", "Same", "  Padded  "],
    );
    ok(collection.close());
  });
});

describe("tombstones and NotFound (rules 3 and 4)", () => {
  test("deleted cards and decks are hidden from list and get", () => {
    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", 1));
    const other = ok(collection.createDeck("Other", 2));
    const live = ok(collection.addCard({ deckId: deck.id, front: "live", back: "" }, 3));
    const dead = ok(collection.addCard({ deckId: deck.id, front: "dead", back: "" }, 4));
    ok(collection.deleteCard(dead.id, 5));
    assert.deepEqual(ok(collection.listCards(deck.id)), [live]);
    assertErr(collection.getCard(dead.id), NotFound);

    ok(collection.deleteDeck(other.id, 6));
    assert.deepEqual(
      ok(collection.listDecks(6)).map((s) => s.deck.id),
      [deck.id],
    );
    ok(collection.close());
  });

  test("deleting a deck deletes its cards", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", 1));
    const keep = ok(collection.createDeck("Keep", 1));
    const cards = [
      ok(collection.addCard({ deckId: deck.id, front: "1", back: "" }, 2)),
      ok(collection.addCard({ deckId: deck.id, front: "2", back: "" }, 3)),
    ];
    const earlier = ok(collection.addCard({ deckId: deck.id, front: "3", back: "" }, 4));
    const untouched = ok(collection.addCard({ deckId: keep.id, front: "4", back: "" }, 4));
    ok(collection.deleteCard(earlier.id, 5));
    ok(collection.deleteDeck(deck.id, 9));
    for (const card of [...cards, earlier]) assertErr(collection.getCard(card.id), NotFound);
    assert.deepEqual(ok(collection.getCard(untouched.id)), untouched);
    ok(collection.close());

    const rows = withRawDb(dir, (db) =>
      db.prepare("SELECT id, deleted_at, updated_at FROM cards ORDER BY created_at, id").all(),
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const card of cards) {
      assert.deepEqual({ ...byId.get(card.id) }, { id: card.id, deleted_at: 9, updated_at: 9 });
    }
    assert.deepEqual(
      { ...byId.get(earlier.id) },
      { id: earlier.id, deleted_at: 5, updated_at: 5 },
      "an earlier tombstone keeps its time",
    );
    assert.deepEqual({ ...byId.get(untouched.id) }, { id: untouched.id, deleted_at: null, updated_at: 4 });
  });

  test("every operation on a deleted or nonexistent deck returns NotFound", () => {
    const collection = open(tempDir());
    const deleted = ok(collection.createDeck("Deleted", 1));
    ok(collection.deleteDeck(deleted.id, 2));
    const live = ok(collection.createDeck("Live", 3));
    const card = ok(collection.addCard({ deckId: live.id, front: "f", back: "b" }, 4));
    const missing = "01890000-0000-7000-8000-000000000000";

    for (const id of [deleted.id, missing]) {
      assertErr(collection.renameDeck(id, "name", 5), NotFound);
      assertErr(collection.renameDeck(id, "  ", 5), NotFound);
      assertErr(collection.deleteDeck(id, 5), NotFound);
      assertErr(collection.listCards(id), NotFound);
      assertErr(collection.addCard({ deckId: id, front: "f", back: "b" }, 5), NotFound);
      assertErr(collection.updateCard(card.id, { deckId: id }, 5), NotFound);
      assertErr(collection.updateCard(card.id, { deckId: id, front: "new" }, 5), NotFound);
    }
    assert.deepEqual(ok(collection.getCard(card.id)), card, "a failed move leaves the card unchanged");
    ok(collection.close());
  });

  test("every operation on a deleted or nonexistent card returns NotFound", () => {
    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", 1));
    const deleted = ok(collection.addCard({ deckId: deck.id, front: "f", back: "b" }, 2));
    ok(collection.deleteCard(deleted.id, 3));
    const missing = "01890000-0000-7000-8000-000000000000";

    for (const id of [deleted.id, missing]) {
      assertErr(collection.getCard(id), NotFound);
      assertErr(collection.updateCard(id, { front: "new" }, 4), NotFound);
      assertErr(collection.updateCard(id, {}, 4), NotFound);
      assertErr(collection.deleteCard(id, 4), NotFound);
    }
    ok(collection.close());
  });
});

describe("timestamps and ids (rules 1 and 2)", () => {
  test("every write sets updatedAt to now and keeps createdAt", () => {
    const dir = tempDir();
    const collection = open(dir);
    const deck = ok(collection.createDeck("Deck", 100));
    assert.deepEqual([deck.createdAt, deck.updatedAt], [100, 100]);
    const renamed = ok(collection.renameDeck(deck.id, "Renamed", 200));
    assert.deepEqual(renamed, { id: deck.id, name: "Renamed", createdAt: 100, updatedAt: 200 });
    // Each write is checked against what was stored, before a later write can overwrite it.
    assert.deepEqual(ok(collection.listDecks(200)).map((s) => s.deck), [renamed]);

    const other = ok(collection.createDeck("Other", 250));
    const card = ok(collection.addCard({ deckId: deck.id, front: "f", back: "b" }, 300));
    assert.deepEqual([card.createdAt, card.updatedAt], [300, 300]);
    assert.deepEqual(ok(collection.getCard(card.id)), card);
    assert.deepEqual(ok(collection.listDecks(300)).map((s) => s.deck), [renamed, other]);
    const edited = ok(collection.updateCard(card.id, { front: "f2" }, 400));
    assert.deepEqual(edited, { ...card, front: "f2", updatedAt: 400 });
    assert.deepEqual(ok(collection.getCard(card.id)), edited);
    const moved = ok(collection.updateCard(card.id, { deckId: other.id }, 500));
    assert.deepEqual(moved, { ...edited, deckId: other.id, updatedAt: 500 });
    assert.deepEqual(ok(collection.getCard(card.id)), moved);
    const touched = ok(collection.updateCard(card.id, {}, 600));
    assert.deepEqual(touched, { ...moved, updatedAt: 600 }, "an empty edit is still a write");
    assert.deepEqual(ok(collection.getCard(card.id)), touched);
    assert.deepEqual(ok(collection.listCards(other.id)), [touched]);
    assert.deepEqual(ok(collection.listCards(deck.id)), []);

    ok(collection.deleteCard(card.id, 700));
    ok(collection.deleteDeck(deck.id, 800));
    ok(collection.close());
    const rows = withRawDb(dir, rawRows);
    assert.deepEqual(
      rows.decks.map((row) => [row.name, row.created_at, row.updated_at, row.deleted_at]),
      [
        ["Renamed", 100, 800, 800],
        ["Other", 250, 250, null],
      ],
    );
    assert.deepEqual(
      rows.cards.map((row) => [row.created_at, row.updated_at, row.deleted_at]),
      [[300, 700, 700]],
    );
  });

  test("ids are UUIDv7 carrying now as their timestamp, and the clock is never read", (t) => {
    const clock = () => assert.fail("the core read the clock");
    t.mock.method(Date, "now", clock);
    t.mock.method(performance, "now", clock);

    const collection = open(tempDir());
    const now = 1_700_000_000_123;
    const deck = ok(collection.createDeck("Deck", now));
    const card = ok(collection.addCard({ deckId: deck.id, front: "f", back: "b" }, now + 1));
    assert.match(deck.id, UUID_V7);
    assert.match(card.id, UUID_V7);
    assert.equal(uuidMillis(deck.id), now);
    assert.equal(uuidMillis(card.id), now + 1);
    assert.equal(uuidMillis(ok(collection.createDeck("Early", 100)).id), 100);
    ok(collection.listDecks(now));
    ok(collection.close());
  });

  test("the source has no clock reads", () => {
    // Forbids the forms that read the clock: `Date.now`, `new Date()` and `new Date` without arguments, and
    // `Date()` called without `new`. `new Date(ms)` converts a given time and is allowed (ts-fsrs takes `Date`s).
    const clockRead =
      /Date\.now|new\s+Date\s*\(\s*\)|new\s+Date\b(?!\s*\()|(?<!new\s+)\bDate\s*\(|performance\.now|process\.hrtime|randomUUIDv7\(/;
    for (const read of ["Date.now()", "new Date()", "new Date( )", "new Date;", "Date()", "x = Date ()"]) {
      assert.match(read, clockRead, read);
    }
    for (const convert of ["new Date(ms)", "new Date(state.dueAt)", "new  Date (0)", "toDate(x)", "isValidDate(x)"]) {
      assert.doesNotMatch(convert, clockRead, convert);
    }
    const sources = readdirSync(new URL("../src", import.meta.url), { recursive: true, encoding: "utf8" }).filter(
      (file) => file.endsWith(".ts"),
    );
    assert.ok(sources.length > 0);
    for (const file of sources) {
      const code = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
      assert.doesNotMatch(code, clockRead, file);
    }
  });
});

describe("ordering and counts (rule 7)", () => {
  test("listCards orders by createdAt, then id", () => {
    const collection = open(tempDir());
    const deck = ok(collection.createDeck("Deck", 1));
    const added: Card[] = [];
    for (const now of [50, 50, 50, 50, 50, 50, 40, 60, 50, 40]) {
      added.push(ok(collection.addCard({ deckId: deck.id, front: `at ${now}`, back: "" }, now)));
    }
    const expected = [...added].sort(
      (x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
    );
    const listed = ok(collection.listCards(deck.id));
    assert.deepEqual(listed, expected);
    assert.deepEqual(
      listed.map((card) => card.createdAt),
      [40, 40, 50, 50, 50, 50, 50, 50, 50, 60],
    );
    ok(collection.close());
  });

  test("DeckSummary counts follow now: total, new and due only count live cards", () => {
    const dir = tempDir();
    const setup = open(dir);
    const deck = ok(setup.createDeck("Deck", 1));
    ok(setup.createDeck("Empty", 2));
    const fresh = ok(setup.addCard({ deckId: deck.id, front: "new", back: "" }, 3));
    const dueAt100 = ok(setup.addCard({ deckId: deck.id, front: "due at 100", back: "" }, 4));
    const dueAt200 = ok(setup.addCard({ deckId: deck.id, front: "due at 200", back: "" }, 5));
    const deletedReviewed = ok(setup.addCard({ deckId: deck.id, front: "deleted, due at 50", back: "" }, 6));
    const deletedNew = ok(setup.addCard({ deckId: deck.id, front: "deleted, new", back: "" }, 7));
    ok(setup.deleteCard(deletedReviewed.id, 8));
    ok(setup.deleteCard(deletedNew.id, 9));
    ok(setup.close());

    // `answer` lands in PR3; mark cards as reviewed the way it will, through `cards.due_at`.
    withRawDb(dir, (db) => {
      const markReviewed = db.prepare("UPDATE cards SET due_at = ? WHERE id = ?");
      markReviewed.run(100, dueAt100.id);
      markReviewed.run(200, dueAt200.id);
      markReviewed.run(50, deletedReviewed.id);
    });

    const collection = open(dir);
    const counts = (now: number) =>
      ok(collection.listDecks(now)).map((s: DeckSummary) => [s.deck.name, s.total, s.new, s.due]);
    assert.deepEqual(counts(99), [
      ["Deck", 3, 1, 0],
      ["Empty", 0, 0, 0],
    ]);
    assert.deepEqual(counts(100), [
      ["Deck", 3, 1, 1],
      ["Empty", 0, 0, 0],
    ]);
    assert.deepEqual(counts(200), [
      ["Deck", 3, 1, 2],
      ["Empty", 0, 0, 0],
    ]);
    const summary = ok(collection.listDecks(100))[0];
    assert.deepEqual(summary?.deck, deck);
    assert.deepEqual(ok(collection.getCard(fresh.id)), fresh);
    ok(collection.close());
  });
});

