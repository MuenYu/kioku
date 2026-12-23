//! TEST ONLY. Throwaway probe for exercising PR follow-up tooling; never merge this into `main`.

use kioku_core::Millis;

fn count_due(due_at: &[Millis], now: Millis) -> usize {
    due_at.iter().filter(|&&due| due <= now).count()
}

#[test]
fn counts_past_due_cards() {
    assert_eq!(count_due(&[10, 20, 40], 30), 2);
}
