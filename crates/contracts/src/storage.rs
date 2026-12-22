use super::*;

/// What Harness keeps on disk, for the Storage section in Settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct StorageUse {
    pub folder: String,
    pub areas: Vec<StorageArea>,
    /// The parallel threads' working copies, largest first.
    pub copies: Vec<ThreadCopy>,
    /// Largest first.
    pub archived: Vec<ArchivedThread>,
    /// Bytes in adapter versions no provider uses.
    #[ts(type = "number")]
    pub unused_adapters: u64,
}

/// What may happen to a parallel thread's working copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CopyState {
    /// A thread in the sidebar, or a start in progress, works here.
    InUse,
    /// Its threads are archived and Git has everything in it.
    Removable,
    /// It holds files or commits that exist nowhere else.
    Changed,
    /// Git has everything in it, but no thread in this profile names it.
    Unowned,
    /// Git cannot say what is in it.
    Unknown,
    /// Harness approved its removal, which has not finished.
    Leftover,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadCopy {
    pub path: String,
    pub thread: Option<String>,
    pub title: Option<String>,
    pub state: CopyState,
    #[ts(type = "number")]
    pub bytes: u64,
    /// What freeing space takes from it without asking about this copy.
    #[ts(type = "number")]
    pub reclaimable: u64,
}

/// What would be lost with a working copy.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CopyChanges {
    /// Uncommitted files, as Git's short status prints them.
    pub files: Vec<String>,
    /// Commits on no branch or tag.
    pub commits: Vec<String>,
    /// Other reasons to keep the copy.
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct StorageArea {
    /// The folder's name in the Harness home.
    pub name: String,
    #[ts(type = "number")]
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ArchivedThread {
    pub id: String,
    pub title: String,
    pub project: Option<String>,
    pub created_at: String,
    #[ts(type = "number")]
    pub bytes: u64,
    /// The thread can still be read, but its working copy was removed.
    pub folder_missing: bool,
}

/// What the app could not do when it started, and where its log is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AppHealth {
    pub problems: Vec<String>,
    /// Text for a bug report: version, system, problems and the end of the log.
    pub diagnostics: String,
}
