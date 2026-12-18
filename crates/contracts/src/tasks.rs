use super::*;

/// One worker in the thread view: its row, and its own transcript built like the main one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WorkerRow {
    #[serde(default)]
    pub can_restart: bool,
    /// Replaced attempts remain inspectable but never count toward current progress.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub previous_attempt: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub restart_provider: Option<String>,
    #[serde(default)]
    pub restart_models: Vec<ModelOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub routing_reason: Option<String>,
    pub id: String,
    pub role: Role,
    pub provider: String,
    /// What the worker does, in plain words; none when the main agent gave no title.
    pub title: Option<String>,
    /// The issue or plan unit it belongs to; workers with the same group show under one row.
    pub group: Option<String>,
    /// The model the session ran on, when the agent says.
    pub model: Option<String>,
    pub model_set: bool,
    pub state: WorkerState,
    /// The worker's last message, or why it failed or stopped.
    pub report: Option<String>,
    /// Files a builder changed, relative to the project.
    pub files: Vec<String>,
    pub items: Vec<ThreadItem>,
    /// Spec 70: the step a running worker is on, or its latest words.
    pub now: Option<String>,
    #[ts(type = "number")]
    pub input_tokens: u64,
    #[ts(type = "number")]
    pub output_tokens: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct TaskLink {
    /// Explicitly reclaim this attempt even if the lead's last written status was identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub take_over_from: Option<String>,
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GraphNode {
    pub task: TaskLink,
    pub owner: Option<String>,
    pub status: String,
    pub waiting: Vec<String>,
    pub retry: bool,
}

/// One step of the main agent's task list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub text: String,
    pub status: StepStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum StepStatus {
    Pending,
    InProgress,
    Queued,
    Failed,
    Stopped,
    Blocked,
    Completed,
}

impl StepStatus {
    /// From an ACP plan or tool call status; anything unknown is pending.
    pub fn from_acp(status: &str) -> Self {
        match status {
            "in_progress" | "inProgress" => Self::InProgress,
            "completed" => Self::Completed,
            "queued" => Self::Queued,
            "failed" => Self::Failed,
            "stopped" | "cancelled" | "canceled" => Self::Stopped,
            "blocked" => Self::Blocked,
            _ => Self::Pending,
        }
    }
}
