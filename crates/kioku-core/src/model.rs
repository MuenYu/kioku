use serde::{Deserialize, Serialize};

/// Unix time in milliseconds, UTC.
pub type Millis = i64;

/// A UUIDv7 string.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct DeckId(pub String);

/// A UUIDv7 string.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct CardId(pub String);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Deck {
    pub id: DeckId,
    pub name: String,
    pub created_at: Millis,
    pub updated_at: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeckSummary {
    pub deck: Deck,
    /// Live cards in the deck.
    pub total: u32,
    /// Cards never reviewed.
    pub new: u32,
    /// Reviewed cards whose due time is at or before `now`.
    pub due: u32,
}

/// Card text is Markdown. Media is referenced as `![alt](media/<sha256>.<ext>)`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Card {
    pub id: CardId,
    pub deck_id: DeckId,
    pub front: String,
    pub back: String,
    pub created_at: Millis,
    pub updated_at: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NewCard {
    pub deck_id: DeckId,
    pub front: String,
    pub back: String,
}

/// Fields left as `None` are unchanged.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CardEdit {
    pub deck_id: Option<DeckId>,
    pub front: Option<String>,
    pub back: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum Rating {
    Again = 1,
    Hard = 2,
    Good = 3,
    Easy = 4,
}

/// When the card would next be due for each rating, if answered now.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct NextDue {
    pub again: Millis,
    pub hard: Millis,
    pub good: Millis,
    pub easy: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DueCard {
    pub card: Card,
    /// `true` when the card has never been reviewed.
    pub is_new: bool,
    pub next_due: NextDue,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReviewOutcome {
    pub card_id: CardId,
    pub rating: Rating,
    pub reviewed_at: Millis,
    pub due_at: Millis,
}

/// A stored media file, named `<sha256>.<ext>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaRef {
    pub file_name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportReport {
    pub decks_added: u32,
    pub decks_updated: u32,
    pub cards_added: u32,
    pub cards_updated: u32,
    pub reviews_added: u32,
    pub media_added: u32,
}
