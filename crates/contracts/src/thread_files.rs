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

/// A look for slides that the user saved: a deck of its own, by its whole path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SlideStyle {
    pub name: String,
    pub path: String,
    pub text: String,
}
