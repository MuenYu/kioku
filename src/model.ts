/** Unix time in milliseconds, UTC. */
export type Millis = number;

/** A UUIDv7 string. */
export type DeckId = string;

/** A UUIDv7 string. */
export type CardId = string;

export interface Deck {
  readonly id: DeckId;
  readonly name: string;
  readonly createdAt: Millis;
  readonly updatedAt: Millis;
}

export interface DeckSummary {
  readonly deck: Deck;
  /** Live cards in the deck. */
  readonly total: number;
  /** Cards never reviewed. */
  readonly new: number;
  /** Reviewed cards whose due time is at or before `now`. */
  readonly due: number;
}

/** Card text is Markdown. Media is referenced as `![alt](media/<sha256>.<ext>)`. */
export interface Card {
  readonly id: CardId;
  readonly deckId: DeckId;
  readonly front: string;
  readonly back: string;
  readonly createdAt: Millis;
  readonly updatedAt: Millis;
}

export interface NewCard {
  readonly deckId: DeckId;
  readonly front: string;
  readonly back: string;
}

/** Fields that are absent are left unchanged. */
export interface CardEdit {
  readonly deckId?: DeckId;
  readonly front?: string;
  readonly back?: string;
}

/** Review rating, matching FSRS: 1 Again, 2 Hard, 3 Good, 4 Easy. */
export const Rating = {
  Again: 1,
  Hard: 2,
  Good: 3,
  Easy: 4,
} as const;
export type Rating = (typeof Rating)[keyof typeof Rating];

/** When the card would next be due for each rating, if answered now. */
export interface NextDue {
  readonly again: Millis;
  readonly hard: Millis;
  readonly good: Millis;
  readonly easy: Millis;
}

export interface DueCard {
  readonly card: Card;
  /** `true` when the card has never been reviewed. */
  readonly isNew: boolean;
  readonly nextDue: NextDue;
}

export interface ReviewOutcome {
  readonly cardId: CardId;
  readonly rating: Rating;
  readonly reviewedAt: Millis;
  readonly dueAt: Millis;
}

/** A stored media file, named `<sha256 hex>.<ext>`. */
export interface MediaRef {
  readonly fileName: string;
}
