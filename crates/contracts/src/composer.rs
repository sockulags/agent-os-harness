use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ThreadMode {
    #[default]
    Work,
    Explore,
}

/// What Lucas picks when he starts a thread (spec 46, 47).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadChoice {
    pub model: Option<String>,
    pub thought_level: Option<String>,
    pub trust: Trust,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub mode: Option<ThreadMode>,
}

/// How much the main agent may do before Lucas says yes (spec 47).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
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
