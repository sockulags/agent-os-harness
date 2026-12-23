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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlanProgress {
    #[ts(type = "number")]
    pub revision: u64,
    pub completed: u32,
    pub remaining: u32,
}

/// The gate's state for one thread. It is saved with the thread so a restart continues it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub held_tasks: Option<Vec<TaskLink>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub quota_reserve: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub report_digest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub progress: Option<PlanProgress>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub decisions: Option<Vec<RunDecision>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub interrupted: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub verified: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub blocked: Option<RunBlock>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub review_stamp: Option<String>,
    /// A user hold survives process restarts and is separate from the pause playbook.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub user_paused: Option<bool>,
    pub phase: RunPhase,
    /// Observable outcome supplied to begin_stage, preserved across handovers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub acceptance: Option<String>,
    /// The latest reason this run could not finish verification.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub quality_issue: Option<String>,
    /// Commit before the first change in this run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub base_commit: Option<String>,
    pub run: Option<String>,
    pub journey: Option<String>,
    pub stage: Option<String>,
    pub stages: Vec<String>,
    pub baseline: Option<String>,
    pub paused: bool,
    /// The agent has written its task list.
    pub tasks: bool,
    /// The working tree's stamp when the run opened, and when it began.
    pub opened_stamp: Option<String>,
    pub begun_stamp: Option<String>,
    /// A file edit the gate let through after the run began.
    pub edited: bool,
    /// Milliseconds since the epoch of the last change the gate saw.
    #[ts(type = "number | null")]
    pub last_change_ms: Option<u64>,
    /// The agent asked to end the run.
    pub ending: bool,
    /// Work skill files read with `read_playbook` in this run.
    #[serde(default)]
    pub read: Vec<String>,
    /// A reviewer worker was started in this run.
    #[serde(default)]
    pub reviewer_started: bool,
    /// An independent worker returned a review in this run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reviewer_completed: Option<bool>,
    /// The latest reviewer owns the verdict until a fresh review replaces it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub review_worker: Option<String>,
    /// A report is input to the lead once, even across a restart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub delivered_review: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub review_requires_changes: Option<bool>,
    /// Spec 71: the user approved the plan the agent proposed in this run.
    #[serde(default)]
    pub plan_approved: bool,
    #[serde(default)]
    #[ts(type = "number")]
    pub plan_revision: u64,
    /// Follow-up prompts sent in a row for unmet rules.
    pub follow_ups: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WaitingMessage {
    /// Pre-0.9.2 assignments may have a deadline or quota limit. Keep the original
    /// value on disk and require the user to take the message back before sending.
    #[serde(default, rename = "night", skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub legacy_limits: Option<LegacyLimits>,
    pub text: String,
    pub attachments: Vec<MediaFile>,
}

/// What this session's queued messages wait for before Harness sends them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum QueueWait {
    /// The checkout and a thread slot have to be free.
    Checkout,
    /// The user chose a time, in Unix seconds.
    Time {
        #[ts(type = "number")]
        at: u64,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaitingInbox {
    /// Preserved after delivery so a slow queue cannot move a thread up again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_submitted_at: Option<String>,
    #[serde(default)]
    pub revision: u32,
    pub pending: Vec<WaitingMessage>,
    pub claimed: Vec<WaitingMessage>,
    /// A concurrent steering request has its own receipt, even for identical text.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steering: Vec<WaitingMessage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LegacyLimits {
    #[serde(default)]
    pub reserve: u8,
    pub stop: Option<i64>,
}
