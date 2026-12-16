use super::*;

/// Review of one thread's current run. The working tree may also contain human edits.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadReview {
    pub run: Option<String>,
    pub scope: String,
    pub files: Vec<String>,
    pub diff: String,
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
