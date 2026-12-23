use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum VersionAction {
    Background,
    Sync,
    Pin,
    Unpin,
    Activate,
    Rollback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum VersionState {
    Current,
    Pending,
    Verified,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderVersion {
    pub provider: String,
    pub active: Option<String>,
    pub target: String,
    pub previous: Option<String>,
    pub pinned: bool,
    pub can_pin: bool,
    pub state: VersionState,
    pub problem: Option<String>,
}
