use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the user picks when they start a thread (spec 46, 47).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThreadChoice {
    pub model: Option<String>,
    pub thought_level: Option<String>,
    pub trust: Trust,
}

/// How much the main agent may do before the user says yes (spec 47).
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS,
)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Trust {
    /// Every change and every command waits for a yes.
    Ask,
    /// Use command categories and custom confirmation patterns.
    #[default]
    Standard,
    /// Skip confirmations while respecting explicit denials.
    Full,
}

/// Spec 70: a playbook the composer offers as `/name`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlaybookCommand {
    pub name: String,
    /// The playbook's first heading.
    pub description: String,
}

impl Trust {
    pub const ALL: [Trust; 3] = [Trust::Ask, Trust::Standard, Trust::Full];
}
