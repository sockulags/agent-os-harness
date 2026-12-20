//! Optional, read-only view of the CrabOS queue. Labels and IDs are public
//! within this OS user account. Commands, paths and credentials stay outside.
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CrabQueue {
    pub limit: u32,
    pub jobs: Vec<CrabJob>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CrabJob {
    pub id: String,
    pub label: Option<String>,
    pub state: CrabPhase,
    pub postgres: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum CrabPhase {
    Waiting,
    Running,
    Stale,
}
