use super::*;

/// One text file in a thread's folder, as it is on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ThreadFile {
    /// From the thread's folder, with forward slashes.
    pub path: String,
    pub text: String,
    /// Names exactly these contents. A save says which contents it replaces.
    pub stamp: String,
}

/// What became of a save.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileSave {
    Saved {
        stamp: String,
    },
    /// Someone else wrote the file first, so nothing was saved. This is what it holds now.
    Changed {
        file: ThreadFile,
    },
}

/// The decks that new slides take their look from: one for this project, one for all of them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SlideStyles {
    pub project: Option<ThreadFile>,
    pub everywhere: Option<ThreadFile>,
}
