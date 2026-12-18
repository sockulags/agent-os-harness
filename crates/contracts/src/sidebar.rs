use super::*;

/// Where a thread stands in the sidebar (spec 61). The core works it out; the UI only shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ThreadStatus {
    /// Verification has a documented obstacle. The run is still open.
    Blocked,
    /// Questions wait for Lucas's answer.
    Waiting,
    /// The last turn ended in an error, so nothing moves until Lucas steps in.
    Stuck,
    /// A turn or a worker runs.
    Running,
    /// Nothing runs and nothing waits.
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ActiveWorker {
    pub id: String,
    pub title: Option<String>,
    pub provider: String,
    pub model: Option<String>,
    pub state: WorkerState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PendingDecision {
    pub id: String,
    pub question: String,
    pub options: Vec<String>,
    pub recommended: Option<String>,
    pub review_in_thread: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConflictThread {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PathConflict {
    pub path: String,
    pub contract: bool,
    pub threads: Vec<ConflictThread>,
}

/// One row of the sidebar (spec 61).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRow {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub decisions: Option<Vec<PendingDecision>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub active_workers: Option<Vec<ActiveWorker>>,
    pub meta: ThreadMeta,
    pub status: ThreadStatus,
    /// Questions without an answer, for the waiting count.
    pub questions: u32,
    /// The time of the thread's last ledger line, or when it was made.
    pub last_activity: String,
    /// When the user last sent a main-thread message, including queued and in-turn messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_message_at: Option<String>,
    /// A done thread whose latest message is older than `threads.foldDoneAfterHours`, folded away in the sidebar.
    pub older: bool,
}

impl ThreadRow {
    pub fn recency(&self) -> &str {
        self.last_message_at
            .as_deref()
            .unwrap_or(&self.meta.created_at)
    }

    pub fn fold(&mut self, before: &str) {
        self.older = self.status == ThreadStatus::Done && self.recency() < before;
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum SubagentStatus {
    Pending,
    InProgress,
    Completed,
    Failed,
    Stopped,
}

impl SubagentStatus {
    pub fn from_acp(status: &str) -> Self {
        match status {
            "in_progress" | "inProgress" => Self::InProgress,
            "completed" => Self::Completed,
            "failed" => Self::Failed,
            "stopped" | "cancelled" | "canceled" => Self::Stopped,
            _ => Self::Pending,
        }
    }

    pub fn active(self) -> bool {
        matches!(self, Self::Pending | Self::InProgress)
    }
}

/// A helper the main agent started with its own tool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SubagentRow {
    pub id: String,
    pub title: String,
    pub status: SubagentStatus,
}
