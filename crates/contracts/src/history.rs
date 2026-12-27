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
    /// Set when the page sent a `HistoryWindow`. Without it nothing is left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub part: Option<HistoryPart>,
}

/// Which old items a page can do without. A page that does not send this gets every item.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryWindow {
    /// The main transcript goes back at least to the first message after this time.
    pub since: Option<String>,
    /// Older items come in portions of about this many bytes.
    pub bytes: usize,
    pub needs: Vec<HistoryNeed>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryNeed {
    /// `None` is the main transcript.
    pub worker: Option<String>,
    /// The page has the items from here on, so a complete reply must carry them again.
    pub held: usize,
    /// The page also wants the items from here on.
    pub from: usize,
}

/// Items keep their index: the page puts a placeholder where one was left out.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryPart {
    /// Items left out after the slice's prefix: of the main transcript, then of each worker.
    pub omitted: Vec<usize>,
    pub older: Vec<OlderItems>,
}

/// Items that go in at `start`, once the slices are applied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OlderItems {
    pub worker: Option<String>,
    pub start: usize,
    pub items: Vec<ThreadItem>,
}
