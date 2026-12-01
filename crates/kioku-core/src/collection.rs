use std::path::Path;

use crate::{
    Card, CardEdit, CardId, Deck, DeckId, DeckSummary, DueCard, ImportReport, MediaRef, Millis,
    NewCard, Rating, ReviewOutcome, Result,
};

/// A collection stored in a directory: `collection.sqlite` plus `media/`.
/// `Collection` is `Send`; callers serialise access to it.
pub struct Collection {
    _private: (),
}

#[allow(unused_variables)]
impl Collection {
    /// Opens the collection in `dir`, creating it and running migrations as needed.
    pub fn open(dir: &Path) -> Result<Self> {
        todo!()
    }

    pub fn list_decks(&self, now: Millis) -> Result<Vec<DeckSummary>> {
        todo!()
    }

    pub fn create_deck(&mut self, name: &str, now: Millis) -> Result<Deck> {
        todo!()
    }

    pub fn rename_deck(&mut self, id: &DeckId, name: &str, now: Millis) -> Result<Deck> {
        todo!()
    }

    /// Deletes the deck and all its cards (tombstones; review logs are kept).
    pub fn delete_deck(&mut self, id: &DeckId, now: Millis) -> Result<()> {
        todo!()
    }

    pub fn list_cards(&self, deck_id: &DeckId) -> Result<Vec<Card>> {
        todo!()
    }

    pub fn get_card(&self, id: &CardId) -> Result<Card> {
        todo!()
    }

    pub fn add_card(&mut self, card: NewCard, now: Millis) -> Result<Card> {
        todo!()
    }

    pub fn update_card(&mut self, id: &CardId, edit: CardEdit, now: Millis) -> Result<Card> {
        todo!()
    }

    pub fn delete_card(&mut self, id: &CardId, now: Millis) -> Result<()> {
        todo!()
    }

    /// The next card to study in `deck_id` (or in every deck when `None`), or `None` when nothing is due.
    pub fn next_due(&self, deck_id: Option<&DeckId>, now: Millis) -> Result<Option<DueCard>> {
        todo!()
    }

    /// Records a review (append-only) and reschedules the card.
    pub fn answer(
        &mut self,
        card_id: &CardId,
        rating: Rating,
        now: Millis,
        duration_ms: u32,
    ) -> Result<ReviewOutcome> {
        todo!()
    }

    /// Stores `bytes` under its content hash; storing the same bytes again is a no-op.
    pub fn add_media(&mut self, bytes: &[u8], ext: &str) -> Result<MediaRef> {
        todo!()
    }

    /// The absolute path of a stored media file.
    pub fn media_path(&self, media: &MediaRef) -> Result<std::path::PathBuf> {
        todo!()
    }

    /// Writes the whole collection to a `.kioku` archive at `out`.
    pub fn export(&self, out: &Path, now: Millis) -> Result<()> {
        todo!()
    }

    /// Merges a `.kioku` archive into this collection. Idempotent.
    pub fn import(&mut self, archive: &Path) -> Result<ImportReport> {
        todo!()
    }
}
