//! Optional, read-only view of the CrabOS queue. Labels and IDs are public
//! within this OS user account. Commands, paths and credentials stay outside.
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CrabQueue {
    pub version: u32,
    pub limit: u32,
    pub jobs: Vec<CrabJob>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CrabJob {
    pub id: String,
    pub label: Option<String>,
    pub state: CrabPhase,
    /// A live supervisor without a reserved execution slot.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parked: Option<bool>,
    /// Live automatic Compose leases and joins since this project started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sharing: Option<CrabSharing>,
    pub postgres: bool,
    pub pid: u32,
    #[serde(default)]
    pub usage: Option<CrabUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CrabSharing {
    pub clients: u32,
    pub reuses: u32,
    pub services: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CrabUsage {
    pub processes: u32,
    #[ts(type = "number")]
    pub cpu_ms: u64,
    pub peak_mib: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum CrabPhase {
    Waiting,
    Running,
    Stale,
}
