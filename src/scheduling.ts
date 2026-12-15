import {
  dateChrono,
  DEFAULT_MAXIMUM_INTERVAL,
  defaultLearningSteps,
  defaultRelearningSteps,
  defineScheduler,
} from "ts-fsrs";
import {
  schedulerDesiredRetentionMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from "ts-fsrs/middlewares";
import { FSRS6_DEFAULT_WEIGHTS, FSRS6Model } from "ts-fsrs/models/fsrs-6";
import type { Millis, NextDue, Rating } from "./model.ts";

/** Contract rule 8: desired retention. */
export const DESIRED_RETENTION = 0.9;

/**
 * The FSRS-6 scheduler every collection uses.
 *
 * It is ts-fsrs's `DefaultScheduler({ version: "FSRS-6", desiredRetention: 0.9 })` built synchronously:
 * `DefaultScheduler` is async (it loads the model with a dynamic import), while this API is synchronous.
 * The middleware list and config match that preset (`test/scheduling.test.ts` checks it), except that
 * the fuzzing middleware is left out. Fuzz is off in the preset anyway, but the middleware still gives
 * every new card a random `cardId` (`crypto.randomUUID`), and seeds its fuzz from the system clock when no seed is given;
 * without it, the scheduling state is a pure function of the card's creation time and its review log.
 */
const scheduler = defineScheduler({ model: FSRS6Model, chrono: dateChrono })
  .use(
    schedulerDesiredRetentionMiddleware,
    schedulerStatsMiddleware,
    schedulerScheduledDaysMiddleware,
    schedulerLearningStepsMiddleware,
    schedulerMaximumIntervalMiddleware,
    schedulerMonotonicIntervalMiddleware,
  )
  .create({
    config: {
      fractionalDays: false,
      weights: Array.from(FSRS6_DEFAULT_WEIGHTS),
      enableShortTerm: true,
      numRelearningSteps: defaultRelearningSteps.length,
      desiredRetention: DESIRED_RETENTION,
      learningSteps: Array.from(defaultLearningSteps),
      relearningSteps: Array.from(defaultRelearningSteps),
      allowModelOverride: false,
      maximumInterval: DEFAULT_MAXIMUM_INTERVAL,
    },
  });

/** The resolved scheduler config, exposed for tests. */
export const schedulerConfig = scheduler.config;

type FsrsCard = ReturnType<typeof scheduler.newCard>;

/** A review log entry as stored: enough to replay the card's scheduling from scratch. */
export interface ReviewEntry {
  rating: Rating;
  reviewedAt: Millis;
}

/**
 * The FSRS state as stored in `cards.fsrs_state`: ts-fsrs's card with its two times as Unix ms, so it
 * survives a JSON round trip unchanged.
 */
export type StoredState = Omit<FsrsCard, "dueAt" | "lastReviewAt"> & {
  dueAt: Millis;
  lastReviewAt: Millis | null;
};

const MS_PER_DAY = 86_400_000;

/**
 * Every time is moved this many whole days forward on its way into ts-fsrs, and back on its way out.
 *
 * ts-fsrs (through srs-kit's `isValidDate`) rejects a `Date` whose time is exactly 0, yet 0 is a valid
 * `Millis`. Shifting by whole days changes nothing else: the FSRS-6 preset measures elapsed time in UTC
 * calendar days (`dateDiffInDays`), and moving both ends by the same whole number of days keeps their
 * UTC day difference; due times are `from + interval`, which shifts with `from`. Contract rule 1 limits
 * times to `0 ≤ ms < 2^48`; shifted, that range stays clear of 0 and inside what a `Date` can hold.
 */
export const TIME_SHIFT_DAYS = 100_000;
const TIME_SHIFT = TIME_SHIFT_DAYS * MS_PER_DAY;

function toDate(time: Millis): Date {
  return new Date(time + TIME_SHIFT);
}

function fromDate(date: Date): Millis {
  return date.getTime() - TIME_SHIFT;
}

function toStored(card: FsrsCard): StoredState {
  return {
    ...card,
    dueAt: fromDate(card.dueAt),
    lastReviewAt: card.lastReviewAt === null ? null : fromDate(card.lastReviewAt),
  };
}

function fromStored(state: StoredState): FsrsCard {
  return {
    ...state,
    dueAt: toDate(state.dueAt),
    lastReviewAt: state.lastReviewAt === null ? null : toDate(state.lastReviewAt),
  } as FsrsCard;
}

/** The state of a card that has never been reviewed. Its start is the card's creation time. */
export function initialState(createdAt: Millis): StoredState {
  return toStored(scheduler.newCard({ now: toDate(createdAt) }));
}

/**
 * The state after reviewing a card in `state` at `now`. Returns `undefined` when `now` is earlier than
 * the card's last review: FSRS cannot schedule a negative elapsed time.
 */
export function review(state: StoredState, rating: Rating, now: Millis): StoredState | undefined {
  if (state.lastReviewAt !== null && now < state.lastReviewAt) return undefined;
  return toStored(scheduler.review({ card: fromStored(state), grade: rating, now: toDate(now) }).card);
}

/** When the card would next be due for each rating at `now` (rule 8). Same precondition as `review`. */
export function preview(state: StoredState, now: Millis): NextDue {
  const due: Partial<Record<Rating, Millis>> = {};
  for (const item of scheduler.preview({ card: fromStored(state), now: toDate(now) })) {
    due[item.grade as Rating] = fromDate(item.card.dueAt);
  }
  return { again: due[1]!, hard: due[2]!, good: due[3]!, easy: due[4]! };
}

/** Rule 9: the state obtained by replaying a card's review log, oldest entry first. */
export function replay(createdAt: Millis, log: readonly ReviewEntry[]): StoredState {
  let state = initialState(createdAt);
  for (const entry of log) {
    const next = review(state, entry.rating, entry.reviewedAt);
    if (next === undefined) throw new Error(`review log is out of order at ${entry.reviewedAt}`);
    state = next;
  }
  return state;
}
