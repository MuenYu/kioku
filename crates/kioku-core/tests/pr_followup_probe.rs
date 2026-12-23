//! TEST ONLY. Throwaway probe for exercising PR follow-up tooling; never merge this into `main`.

use kioku_core::Millis;

const DAY_MS: Millis = 86_400_000;

/// Reviewed cards that are due at `now`, as `DeckSummary::due` counts them.
fn count_due(due_at: &[Millis], now: Millis) -> usize {
    due_at.iter().filter(|&&due| due <= now).count()
}

/// Cards that are due now or become due within the next `days` days.
fn count_due_by_day(due_at: &[Millis], now: Millis, days: i64) -> usize {
    count_due(due_at, now + days * DAY_MS)
}

#[test]
fn counts_past_due_cards() {
    assert_eq!(count_due(&[10, 20, 25, 40], 30), 3);
}

#[test]
fn handles_card_due_exactly_now() {
    assert_eq!(count_due(&[100, 200], 100), 1);
}

#[test]
fn counts_nothing_for_an_empty_slice() {
    assert_eq!(count_due(&[], 100), 0);
}

#[test]
fn counts_cards_due_within_a_week() {
    let eight_days = 8 * DAY_MS;
    assert_eq!(count_due_by_day(&[0, 1_000, eight_days], 0, 7), 2);
}
