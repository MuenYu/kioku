import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, TaggedError } from "better-result";
import {
  Collection,
  Invalid,
  NotFound,
  NotImplementedError,
  Rating,
  StorageError,
  UnsupportedVersion,
} from "kioku-core";
import type { CoreError, MediaRef, NextDue } from "kioku-core";

test("the package entry loads by name", async () => {
  const entry = await import("kioku-core");
  for (const name of [
    "Collection",
    "NotFound",
    "Invalid",
    "UnsupportedVersion",
    "StorageError",
    "NotImplementedError",
    "Rating",
  ]) {
    assert.ok(name in entry, `${name} is exported`);
  }
});

test("Collection exposes every contract method", () => {
  assert.equal(typeof Collection.open, "function");
  const methods = [
    "listDecks",
    "createDeck",
    "renameDeck",
    "deleteDeck",
    "listCards",
    "getCard",
    "addCard",
    "updateCard",
    "deleteCard",
    "nextDue",
    "answer",
    "addMedia",
    "mediaPath",
    "close",
  ] as const;
  for (const method of methods) {
    assert.equal(typeof Collection.prototype[method], "function", `${method} exists`);
  }
});

test("error classes are tagged errors with their payload", () => {
  const notFound = new NotFound({ message: "deck x" });
  assert.equal(notFound._tag, "NotFound");
  assert.equal(notFound.message, "deck x");
  assert.ok(notFound instanceof Error);
  assert.ok(TaggedError.is(notFound));
  assert.ok(NotFound.is(notFound));
  assert.ok(!Invalid.is(notFound));

  const invalid = new Invalid({ message: "empty name" });
  assert.equal(invalid._tag, "Invalid");

  const version = new UnsupportedVersion({ found: 3, supported: 2 });
  assert.equal(version._tag, "UnsupportedVersion");
  assert.equal(version.found, 3);
  assert.equal(version.supported, 2);
  assert.match(version.message, /3/);

  const cause = new Error("disk full");
  const storage = new StorageError({ message: "write failed", cause });
  assert.equal(storage._tag, "StorageError");
  assert.equal(storage.cause, cause);
});

test("errors travel in Result.err and match exhaustively by tag", () => {
  const errors: CoreError[] = [
    new NotFound({ message: "a" }),
    new Invalid({ message: "b" }),
    new UnsupportedVersion({ found: 2, supported: 1 }),
    new StorageError({ message: "c", cause: null }),
  ];
  const tags = errors.map((error) => {
    const result: Result<number, CoreError> = Result.err(error);
    assert.ok(result.isErr());
    return result.error.match({
      NotFound: () => "NotFound",
      Invalid: () => "Invalid",
      UnsupportedVersion: () => "UnsupportedVersion",
      StorageError: () => "StorageError",
    });
  });
  assert.deepEqual(tags, ["NotFound", "Invalid", "UnsupportedVersion", "StorageError"]);
});

test("NotImplementedError is a plain Error, not a tagged error", () => {
  const error = new NotImplementedError("Collection.open");
  assert.ok(error instanceof Error);
  assert.ok(!TaggedError.is(error));
  assert.equal(error.name, "NotImplementedError");
});

test("Rating uses the FSRS values", () => {
  assert.deepEqual(Rating, { Again: 1, Hard: 2, Good: 3, Easy: 4 });
});

test("model types are usable as plain data", () => {
  const ref: MediaRef = { fileName: `${"a".repeat(64)}.png` };
  const next: NextDue = { again: 1, hard: 2, good: 3, easy: 4 };
  assert.deepEqual(JSON.parse(JSON.stringify({ ref, next })), { ref, next });
});
