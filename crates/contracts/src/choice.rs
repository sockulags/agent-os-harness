use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What Lucas picks when he starts a thread (spec 46, 47).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadChoice {
    pub model: Option<String>,
    pub thought_level: Option<String>,
    pub trust: Trust,
}

/// How much the main agent may do before Lucas says yes (spec 47).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Trust {
    /// Every change and every command waits for a yes.
    Ask,
    /// Commands matching `gate.confirmPatterns` wait.
    #[default]
    Standard,
    /// Nothing waits; the run rules still hold.
    Full,
}
