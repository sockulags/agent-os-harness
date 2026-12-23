use super::*;

/// Something a backup leaves out that exists nowhere else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LeftOut {
    /// The conversation it belongs to, or the folder's name.
    pub title: String,
    pub path: String,
}

/// What to say before a backup is made.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct BackupCheck {
    /// Working copies with changes that exist only there, or that Git cannot read.
    pub unsaved: Vec<LeftOut>,
    /// Folders with files made by conversations without a project.
    pub loose: Vec<LeftOut>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct BackupSaved {
    pub path: String,
    #[ts(type = "number")]
    pub bytes: u64,
    pub conversations: u32,
    /// What could not be read and is missing from the file, one sentence each.
    pub skipped: Vec<String>,
}

/// One thing in a backup compared with this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ImportState {
    /// The backup has nothing to bring.
    Nothing,
    /// This computer has none, so the backup's is added.
    New,
    /// Both have one. This computer's stays unless the user chooses the backup's.
    Different,
}

/// Named things in a backup, such as skills.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportNames {
    pub new: Vec<String>,
    pub different: Vec<String>,
}

/// A setting that decides what agents may do or what starts. It needs a choice of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GuardedSetting {
    pub key: String,
    pub here: String,
    pub backup: String,
}

/// A checked backup, before anything on this computer has changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub file: String,
    pub created_at: String,
    pub harness_version: String,
    pub new_conversations: u32,
    /// Conversations that are here already. They stay as they are.
    pub kept_conversations: u32,
    /// Project folders the new conversations name and this computer does not have.
    pub missing_folders: Vec<String>,
    /// New conversations that were set to skip questions this computer asks.
    pub lowered_trust: u32,
    pub settings: ImportState,
    pub guarded: Vec<GuardedSetting>,
    /// Projects whose MCP servers were approved. Approvals are never imported.
    pub approved_projects: u32,
    pub preferences: ImportState,
    /// The backup's own preferences text, when it would change something.
    pub preferences_text: Option<String>,
    pub schedules: ImportNames,
    pub skills: ImportNames,
}

/// What the user takes from a backup where this computer has its own.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportChoices {
    pub settings: bool,
    /// Every guarded setting, as the preview listed them.
    pub guarded: bool,
    pub preferences: bool,
    pub schedules: bool,
    pub skills: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportDone {
    pub conversations: u32,
    /// The folder with the files that were replaced.
    pub old_files: Option<String>,
    /// What was left as it was, and why.
    pub notes: Vec<String>,
}
