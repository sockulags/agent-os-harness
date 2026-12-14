use super::*;

/// Where a thread's run stands, as the gate sees it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum RunPhase {
    /// The thread started a run that has not begun: no file may change yet.
    #[default]
    Open,
    Begun,
    Ended,
}

/// A turn may stop without approving or ending its run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunBlock {
    /// A legacy review requested changes without recording the reviewed scope.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub refresh_review: Option<bool>,
    pub reason: String,
    pub needs_review: bool,
    pub worker: Option<String>,
    pub review_state: Option<WorkerState>,
    pub pull_request: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum UserAction {
    Goal,
    Scope,
    Acceptance,
    Close,
    Interrupt,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunDecision {
    pub action: UserAction,
    pub instruction: String,
    pub previous_check: Option<String>,
    pub value: String,
    pub archive: bool,
    #[ts(type = "number")]
    pub at_ms: u64,
}
