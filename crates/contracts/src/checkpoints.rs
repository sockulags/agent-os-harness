use super::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CheckpointAction {
    List,
    Save,
    Compare { point: String, latest: String },
    Fork { point: String, latest: String },
    Restore { point: String, latest: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckpointView {
    pub points: Vec<String>,
    pub diff: String,
    pub folder: Option<String>,
}
