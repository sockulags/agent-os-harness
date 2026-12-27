use super::*;

/// What a piece of media is, which decides how the thread shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum MediaKind {
    Image,
    Video,
    File,
}

/// Spec 68: one file on disk the thread shows: an image, a video or another file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    /// Absolute.
    pub path: String,
    pub kind: MediaKind,
    #[ts(type = "number")]
    pub bytes: u64,
    /// An image's width and height in pixels, when its first bytes say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub shape: Option<[u32; 2]>,
}

/// Spec 68: media shown together under a message: a folder's images, or the files one message
/// named.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MediaGroup {
    /// The folder, when the message named one.
    pub folder: Option<String>,
    pub files: Vec<MediaFile>,
    /// How many images the folder holds; `files` lists at most `media.folderLimit` of them.
    pub total: u32,
}

/// Spec 68: one file's change, as a unified diff.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub added: u32,
    pub removed: u32,
    /// Lines starting with `+`, `-` or a space, with `@@` lines between hunks.
    pub patch: String,
}

/// The `media` settings section (spec 68).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default, rename_all = "camelCase")]
pub struct MediaSettings {
    pub render_max_height: u32,
    pub render_max_kb: u32,
    /// HTTPS hosts a visual reply may load scripts, styles and fonts from. Empty by default:
    /// public package CDNs serve anyone's code, and every request leaves the machine.
    /// Chart.js ships inside Harness.
    pub render_hosts: Vec<String>,
    /// Thumbnails in a row before "+N".
    pub thumbnails: u32,
    /// The most images of one folder the thread lists.
    pub folder_limit: u32,
    /// The largest file the user can attach to a message.
    pub attachment_max_mb: u32,
    /// Files other than images and videos that show as a row when a message names them.
    pub file_extensions: Vec<String>,
    /// Maximum number of data rows shown in a CSV or TSV.
    pub table_rows: u32,
    /// Spec 70: pasted text with at least this many lines goes as a text file instead.
    pub paste_as_file_lines: u32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShowHtml {
    pub title: String,
    pub html: Option<String>,
    pub path: Option<String>,
    pub height: Option<u32>,
}

fn default_file_extensions() -> Vec<String> {
    [
        "pdf", "md", "html", "csv", "xlsx", "docx", "pptx", "zip", "txt", "log", "markdown", "htm",
        "tsv", "mp3", "wav", "m4a", "ogg", "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "jsonc",
        "yaml", "yml", "toml", "xml", "css", "scss", "rs", "py", "java", "c", "h", "cpp", "hpp",
        "cs", "go", "rb", "php", "sql", "sh", "ps1",
    ]
    .map(str::to_owned)
    .to_vec()
}

impl Default for MediaSettings {
    fn default() -> Self {
        Self {
            render_max_height: 1200,
            render_max_kb: 512,
            render_hosts: Vec::new(),
            thumbnails: 4,
            folder_limit: 200,
            attachment_max_mb: 20,
            file_extensions: default_file_extensions(),
            table_rows: 5000,
            paste_as_file_lines: 40,
        }
    }
}
