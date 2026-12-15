// Smoke test: proves the TypeScript test pipeline runs and the public surface is exported.
// It checks only things that stay true once the methods are implemented.
import assert from "node:assert/strict";
import { test } from "node:test";

import { Collection, Invalid, NotFound, Rating, StorageError, UnsupportedVersion } from "../src/index.ts";

test("the public API is exported", () => {
  assert.equal(typeof Collection.open, "function");
  const methods = Object.getOwnPropertyNames(Collection.prototype).filter((name) => name !== "constructor");
  assert.deepEqual(methods.sort(), [
    "addCard",
    "addMedia",
    "answer",
    "close",
    "createDeck",
    "deleteCard",
    "deleteDeck",
    "getCard",
    "listCards",
    "listDecks",
    "mediaPath",
    "nextDue",
    "renameDeck",
    "updateCard",
  ]);
  assert.deepEqual(Rating, { Again: 1, Hard: 2, Good: 3, Easy: 4 });
});

test("errors are tagged and carry their fields", () => {
  const cause = new Error("disk full");
  const notFound = new NotFound({ message: "deck x" });
  assert.equal(notFound._tag, "NotFound");
  assert.equal(notFound.message, "deck x");
  assert.equal(new Invalid({ message: "empty name" })._tag, "Invalid");
  const unsupported = new UnsupportedVersion({ found: 3, supported: 2 });
  assert.equal(unsupported._tag, "UnsupportedVersion");
  assert.equal(unsupported.found, 3);
  assert.equal(unsupported.supported, 2);
  const storage = new StorageError({ message: "write failed", cause });
  assert.equal(storage._tag, "StorageError");
  assert.equal(storage.cause, cause);
});
