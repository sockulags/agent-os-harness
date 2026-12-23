use super::*;

/// One folder in the new-thread folder picker (spec 13, rev 6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub name: String,
    pub path: String,
    /// The folder is a Git repository: it has `.git`.
    pub repo: bool,
    /// The checked-out branch, when the folder is a repository on a branch.
    pub branch: Option<String>,
}

/// A folder and the folders in it, for the picker. With no `folder`, `folders` holds the
/// places to start from: the home folder and each drive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FolderListing {
    pub folder: Option<FolderEntry>,
    pub parent: Option<String>,
    pub folders: Vec<FolderEntry>,
}
