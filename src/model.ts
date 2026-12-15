/** Unix time in milliseconds, UTC. */
export type Millis = number;

/** A UUIDv7 string. */
export type DeckId = string;

/** A UUIDv7 string. */
export type CardId = string;

export interface Deck {
  id: DeckId;
  name: string;
  createdAt: Millis;
  updatedAt: Millis;
}

export interface DeckSummary {
  deck: Deck;
  /** Live cards in the deck. */
  total: number;
  /** Live cards never reviewed. */
  new: number;
  /** Live reviewed cards whose due time is at or before `now`. */
  due: number;
}

/** Card text is Markdown. Media is referenced as `![alt](media/<sha256>.<ext>)`. */
export interface Card {
  id: CardId;
  deckId: DeckId;
  front: string;
  back: string;
  createdAt: Millis;
  updatedAt: Millis;
}

export interface NewCard {
  deckId: DeckId;
  front: string;
  back: string;
}

/** Fields left out are unchanged. */
export interface CardEdit {
  deckId?: DeckId;
  front?: string;
  back?: string;
}

/** FSRS rating values. */
export const Rating = {
  Again: 1,
  Hard: 2,
  Good: 3,
  Easy: 4,
} as const;

export type Rating = (typeof Rating)[keyof typeof Rating];

/** When the card would next be due for each rating, if answered at the same `now`. */
export interface NextDue {
  again: Millis;
  hard: Millis;
  good: Millis;
  easy: Millis;
}

export interface DueCard {
  card: Card;
  /** `true` when the card has never been reviewed. */
  isNew: boolean;
  nextDue: NextDue;
}

export interface ReviewOutcome {
  cardId: CardId;
  rating: Rating;
  reviewedAt: Millis;
  dueAt: Millis;
}

/** A stored media file, named `<sha256 hex>.<ext>`. */
export interface MediaRef {
  fileName: string;
}
