use super::*;

/// The thread list a page holds: which run of the app gave it, and how far it had come.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ListVersion {
    /// Empty when the page holds no list.
    pub list: String,
    pub revision: u32,
}

/// What differs from the list the page holds, or all of it when `base` is none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ListUpdate {
    pub version: ListVersion,
    pub base: Option<u32>,
    /// The number of rows in the finished list.
    pub total: usize,
    /// Threads that left the list.
    pub removed: Vec<String>,
    /// New and changed rows, in the order of the list.
    pub rows: Vec<ThreadRow>,
    /// The place of each of these rows in the finished list. Empty when `rows` is all of it.
    pub places: Vec<usize>,
}

/// A page that names no version, such as one from an earlier release, gets plain rows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(untagged)]
pub enum ThreadList {
    Rows(Vec<ThreadRow>),
    Update(ListUpdate),
}
