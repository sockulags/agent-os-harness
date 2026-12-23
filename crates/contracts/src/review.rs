use super::*;

/// Review of one thread's current run. The working tree may also contain human edits.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadReview {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub verification: Option<VerificationSnapshot>,
    pub run: Option<String>,
    pub scope: String,
    pub files: Vec<String>,
    pub summary: Option<String>,
    pub claims: Vec<ReviewClaim>,
    pub decisions: Vec<String>,
    pub reviews: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ReviewClaim {
    pub claim: String,
    pub verdict: String,
    pub check: String,
    pub artifacts: Vec<ReviewArtifact>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReviewArtifact {
    pub path: String,
    pub side: EvidenceSide,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum EvidenceSide {
    Before,
    After,
    Log,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", content = "content", rename_all = "camelCase")]
pub enum ArtifactPreview {
    Text(String),
    Image(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum VerificationStatus {
    Current,
    Stale,
    Unconfirmed,
    Pending,
    Blocked,
    Failed,
    Closed,
    Interrupted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct VerificationSnapshot {
    pub status: VerificationStatus,
    pub outcome: Option<String>,
    pub criteria: Vec<String>,
    pub retired: Vec<String>,
    pub revision: Option<String>,
}

/// What a thread has changed since the work began, file by file.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ChangeList {
    /// The commit the files are compared with. A review keeps it, so commits between rounds do not
    /// hide what was already changed.
    pub base: String,
    pub head: String,
    /// Changes that are not in a commit yet.
    pub uncommitted: bool,
    pub files: Vec<ChangedFile>,
    /// False when more files changed than the list holds, also outside the project folder.
    pub whole: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub kind: FileChange,
    pub added: u32,
    pub removed: u32,
    /// Git's name for exactly these contents. Absent when the file is gone or cannot be told apart.
    pub stamp: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum FileChange {
    Added,
    Edited,
    Deleted,
    /// Not text, or too large to show.
    Binary,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FilePatch {
    /// Hunks only: `@@` lines, and lines starting with `+`, `-` or a space.
    pub patch: String,
    /// Compared with the contents the user saw last, not with the start of the work.
    pub since: bool,
    /// Only the beginning is here.
    pub cut: bool,
}
