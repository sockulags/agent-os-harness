use super::*;

/// A desktop viewer receives exactly the selection that opened it.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ViewerRequest {
    pub thread: String,
    pub title: String,
    pub table_rows: u32,
    pub content: ViewerContent,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ViewerContent {
    Page {
        id: String,
    },
    File {
        path: String,
    },
    Gallery {
        files: Vec<MediaFile>,
        start: u32,
        total: u32,
    },
    Diagram {
        source: String,
        language: DiagramLanguage,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum DiagramLanguage {
    Mermaid,
    Svg,
    Diagram,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ViewerAnnotation {
    pub thread: String,
    pub file: MediaFile,
    pub note: String,
}
