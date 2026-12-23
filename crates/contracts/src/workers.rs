use super::*;

/// Where a worker is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum WorkerState {
    /// Waiting for a free place under `workers.maxParallel`.
    Queued,
    Running,
    Done,
    Failed,
    Stopped,
}

impl WorkerState {
    pub fn finished(self) -> bool {
        matches!(
            self,
            WorkerState::Done | WorkerState::Failed | WorkerState::Stopped
        )
    }
}

/// A worker as `wait_workers` reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WorkerStatus {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub routing_reason: Option<String>,
    pub id: String,
    pub role: Role,
    pub provider: String,
    /// The model the role asks for, if any.
    pub model: Option<String>,
    /// The model the session ran on, when the agent says.
    #[serde(default)]
    pub ran_on: Option<String>,
    /// Whether Harness could set the model the role asks for.
    #[serde(default)]
    pub model_set: bool,
    pub state: WorkerState,
    /// The worker's last message, once it finished; the reason, when it failed.
    pub report: Option<String>,
    /// Files the worker changed, relative to the project.
    pub files: Vec<String>,
    #[ts(type = "number")]
    pub input_tokens: u64,
    #[ts(type = "number")]
    pub output_tokens: u64,
}
