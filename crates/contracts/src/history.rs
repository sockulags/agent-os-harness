use super::*;

/// Reuse these exact numbers of leading and trailing items from the base revision.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistorySlice {
    pub prefix: usize,
    pub suffix: usize,
}

/// Only transcript arrays are compressed. All other fields are complete snapshots.
#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ThreadUpdate {
    pub revision: u32,
    pub base: Option<u32>,
    pub main: HistorySlice,
    pub workers: Vec<HistorySlice>,
    pub view: ThreadView,
}
