import type { Result } from "better-result";
import { NotImplementedError } from "./errors.ts";
import type { Invalid, NotFound, StorageError, UnsupportedVersion } from "./errors.ts";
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
 * One open collection: `dir/collection.sqlite` plus `dir/media/`.
 *
 * Behaviour is defined in `docs/contracts/core-api.md`. Every method is synchronous and returns a
 * `Result`; expected failures are `Err`, programming errors (including calls after `close`) throw.
 */
export class Collection {
  private constructor() {}

  /** Opens the collection in `dir`, creating the database and media directory when missing. */
  static open(dir: string): Result<Collection, UnsupportedVersion | StorageError> {
    void dir;
    throw new NotImplementedError("Collection.open");
  }

  listDecks(now: Millis): Result<DeckSummary[], StorageError> {
    void now;
    throw new NotImplementedError("Collection.listDecks");
  }

  createDeck(name: string, now: Millis): Result<Deck, Invalid | StorageError> {
    void name;
    void now;
    throw new NotImplementedError("Collection.createDeck");
  }

  renameDeck(id: DeckId, name: string, now: Millis): Result<Deck, NotFound | Invalid | StorageError> {
    void id;
    void name;
    void now;
    throw new NotImplementedError("Collection.renameDeck");
  }

  /** Tombstones the deck and its live cards. */
  deleteDeck(id: DeckId, now: Millis): Result<void, NotFound | StorageError> {
    void id;
    void now;
    throw new NotImplementedError("Collection.deleteDeck");
  }

  listCards(deckId: DeckId): Result<Card[], NotFound | StorageError> {
    void deckId;
    throw new NotImplementedError("Collection.listCards");
  }

  getCard(id: CardId): Result<Card, NotFound | StorageError> {
    void id;
    throw new NotImplementedError("Collection.getCard");
  }

  addCard(card: NewCard, now: Millis): Result<Card, NotFound | Invalid | StorageError> {
    void card;
    void now;
    throw new NotImplementedError("Collection.addCard");
  }

  updateCard(id: CardId, edit: CardEdit, now: Millis): Result<Card, NotFound | Invalid | StorageError> {
    void id;
    void edit;
    void now;
    throw new NotImplementedError("Collection.updateCard");
  }

  deleteCard(id: CardId, now: Millis): Result<void, NotFound | StorageError> {
    void id;
    void now;
    throw new NotImplementedError("Collection.deleteCard");
  }

  /** The next card to study in `deckId`, or across all decks when `deckId` is `null`. Never writes. */
  nextDue(deckId: DeckId | null, now: Millis): Result<DueCard | null, NotFound | StorageError> {
    void deckId;
    void now;
    throw new NotImplementedError("Collection.nextDue");
  }

  answer(
    cardId: CardId,
    rating: Rating,
    now: Millis,
    durationMs: number,
  ): Result<ReviewOutcome, NotFound | Invalid | StorageError> {
    void cardId;
    void rating;
    void now;
    void durationMs;
    throw new NotImplementedError("Collection.answer");
  }

  addMedia(bytes: Uint8Array, ext: string): Result<MediaRef, Invalid | StorageError> {
    void bytes;
    void ext;
    throw new NotImplementedError("Collection.addMedia");
  }

  /** Absolute path of a stored media file. */
  mediaPath(ref: MediaRef): Result<string, Invalid | NotFound | StorageError> {
    void ref;
    throw new NotImplementedError("Collection.mediaPath");
  }

  /** Releases the database handle. Any later call on this instance is a programming error. */
  close(): Result<void, StorageError> {
    throw new NotImplementedError("Collection.close");
  }
}
