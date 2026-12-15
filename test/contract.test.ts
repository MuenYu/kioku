// Contract test: pins every public signature to the table in docs/contracts/core-api.md.
// The checks are type-level, so `tsc --noEmit` fails when a signature, Ok type or error union drifts
// (including a method that starts returning a Promise). Changing an expectation here is a contract change
// and needs the Lead task's approval.
import { test } from "node:test";

import type { Result } from "better-result";

import type {
  Card,
  CardEdit,
  CardId,
  Collection,
  Deck,
  DeckId,
  DeckSummary,
  DueCard,
  Invalid,
  MediaRef,
  Millis,
  NewCard,
  NotFound,
  Rating,
  ReviewOutcome,
  StorageError,
  UnsupportedVersion,
} from "../src/index.ts";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type Method<K extends keyof Collection> = Collection[K];

export type Signatures = [
  Expect<Equal<typeof Collection.open, (dir: string) => Result<Collection, UnsupportedVersion | StorageError>>>,
  Expect<Equal<Method<"listDecks">, (now: Millis) => Result<DeckSummary[], StorageError>>>,
  Expect<Equal<Method<"createDeck">, (name: string, now: Millis) => Result<Deck, Invalid | StorageError>>>,
  Expect<
    Equal<Method<"renameDeck">, (id: DeckId, name: string, now: Millis) => Result<Deck, NotFound | Invalid | StorageError>>
  >,
  Expect<Equal<Method<"deleteDeck">, (id: DeckId, now: Millis) => Result<void, NotFound | StorageError>>>,
  Expect<Equal<Method<"listCards">, (deckId: DeckId) => Result<Card[], NotFound | StorageError>>>,
  Expect<Equal<Method<"getCard">, (id: CardId) => Result<Card, NotFound | StorageError>>>,
  Expect<Equal<Method<"addCard">, (card: NewCard, now: Millis) => Result<Card, NotFound | Invalid | StorageError>>>,
  Expect<
    Equal<
      Method<"updateCard">,
      (id: CardId, edit: CardEdit, now: Millis) => Result<Card, NotFound | Invalid | StorageError>
    >
  >,
  Expect<Equal<Method<"deleteCard">, (id: CardId, now: Millis) => Result<void, NotFound | StorageError>>>,
  Expect<
    Equal<Method<"nextDue">, (deckId: DeckId | null, now: Millis) => Result<DueCard | null, NotFound | StorageError>>
  >,
  Expect<
    Equal<
      Method<"answer">,
      (
        cardId: CardId,
        rating: Rating,
        now: Millis,
        durationMs: number,
      ) => Result<ReviewOutcome, NotFound | Invalid | StorageError>
    >
  >,
  Expect<Equal<Method<"addMedia">, (bytes: Uint8Array, ext: string) => Result<MediaRef, Invalid | StorageError>>>,
  Expect<Equal<Method<"mediaPath">, (ref: MediaRef) => Result<string, NotFound | Invalid | StorageError>>>,
  Expect<Equal<Method<"close">, () => Result<void, StorageError>>>,
];

test("public signatures match the contract (checked by tsc --noEmit)", () => {});
