use super::*;

/// Where a presentation is. `turn` grows with each move, so that a move is played only once.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SlidePlace {
    pub at: u32,
    pub step: u32,
    /// The slide that this one takes over from, when the presentation moves on.
    pub last: Option<u32>,
    pub turn: u32,
    pub black: bool,
}

/// All that the window for the audience gets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AudienceShow {
    /// `html` is the deck without the speaker's notes, and is left out while it is the same.
    Slide {
        html: Option<String>,
        place: SlidePlace,
    },
    Picture {
        path: String,
        address: Option<String>,
    },
    /// Where a film or sound is served. The window may read no other.
    Media {
        path: String,
        address: Option<String>,
    },
}

/// All that the window for the audience can say.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AudienceSays {
    Ready,
    Picture { path: String },
    Media { path: String },
    Key { key: String, shift: bool },
    Move { forward: bool },
    Closed,
}
