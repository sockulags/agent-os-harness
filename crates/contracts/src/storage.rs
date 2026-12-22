use super::*;

/// What Harness keeps on disk, for the Storage section in Settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct StorageUse {
    pub folder: String,
    pub areas: Vec<StorageArea>,
    /// Newest first.
    pub archived: Vec<ArchivedThread>,
    /// Bytes in adapter versions no provider uses.
    #[ts(type = "number")]
    pub unused_adapters: u64,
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
