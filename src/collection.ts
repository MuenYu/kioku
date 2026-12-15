import type { Result } from "better-result";

import {
  type Invalid,
  type NotFound,
  NotImplementedError,
  type StorageError,
  type UnsupportedVersion,
} from "./errors.ts";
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

/**
 * One open kioku collection: `dir/collection.sqlite` plus `dir/media/`.
 *
 * Every method is synchronous. Expected failures are returned as `Err` with the listed error
 * union; a thrown exception always means a bug (including calling a method after `close`).
 * Behaviour is defined in `docs/contracts/core-api.md`.
 */
export class Collection {
  private constructor() {}

  /** Opens the collection in `dir`, creating `collection.sqlite` and `media/` when missing. */
  static open(dir: string): Result<Collection, UnsupportedVersion | StorageError> {
    throw new NotImplementedError("Collection.open");
  }

  /** Live decks with their card counts as of `now`. */
  listDecks(now: Millis): Result<DeckSummary[], StorageError> {
    throw new NotImplementedError("Collection.listDecks");
  }

  createDeck(name: string, now: Millis): Result<Deck, Invalid | StorageError> {
    throw new NotImplementedError("Collection.createDeck");
  }

  renameDeck(id: DeckId, name: string, now: Millis): Result<Deck, NotFound | Invalid | StorageError> {
    throw new NotImplementedError("Collection.renameDeck");
  }

  /** Tombstones the deck and its live cards. */
  deleteDeck(id: DeckId, now: Millis): Result<void, NotFound | StorageError> {
    throw new NotImplementedError("Collection.deleteDeck");
  }

  /** Live cards in the deck, ordered by `createdAt`, then `id`. */
  listCards(deckId: DeckId): Result<Card[], NotFound | StorageError> {
    throw new NotImplementedError("Collection.listCards");
  }

  getCard(id: CardId): Result<Card, NotFound | StorageError> {
    throw new NotImplementedError("Collection.getCard");
  }

  addCard(card: NewCard, now: Millis): Result<Card, NotFound | Invalid | StorageError> {
    throw new NotImplementedError("Collection.addCard");
  }

  /** Applies the fields present in `edit`; absent fields stay unchanged. */
  updateCard(id: CardId, edit: CardEdit, now: Millis): Result<Card, NotFound | Invalid | StorageError> {
    throw new NotImplementedError("Collection.updateCard");
  }

  deleteCard(id: CardId, now: Millis): Result<void, NotFound | StorageError> {
    throw new NotImplementedError("Collection.deleteCard");
  }

  /** The next card to study in `deckId` (or in every deck when `null`); `null` when none. Never writes. */
  nextDue(deckId: DeckId | null, now: Millis): Result<DueCard | null, NotFound | StorageError> {
    throw new NotImplementedError("Collection.nextDue");
  }

  /** Appends a review log entry and updates the card's scheduling state. */
  answer(
    cardId: CardId,
    rating: Rating,
    now: Millis,
    durationMs: number,
  ): Result<ReviewOutcome, NotFound | Invalid | StorageError> {
    throw new NotImplementedError("Collection.answer");
  }

  /** Stores `bytes` as `media/<sha256 hex>.<ext>`. */
  addMedia(bytes: Uint8Array, ext: string): Result<MediaRef, Invalid | StorageError> {
    throw new NotImplementedError("Collection.addMedia");
  }

  /** Absolute path of a stored media file inside `dir/media/`. */
  mediaPath(ref: MediaRef): Result<string, NotFound | Invalid | StorageError> {
    throw new NotImplementedError("Collection.mediaPath");
  }

  /** Closes the database. The instance must not be used afterwards. */
  close(): Result<void, StorageError> {
    throw new NotImplementedError("Collection.close");
  }
}
