use super::*;

/// The session's model did not offer the thought level the thread asks for.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LevelFallback {
    /// The name of the level it runs on instead; none when the model has no levels.
    pub runs_on: Option<String>,
}

/// What a thread is, kept beside its ledger.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadMeta {
    pub id: String,
    pub title: String,
    /// The provider of the main agent.
    pub provider: String,
    /// The project folder, if the thread has one.
    pub project: Option<String>,
    pub created_at: String,
    /// The agent's ACP session, once it has one, for `session/load` after a restart.
    pub session_id: Option<String>,
    /// The main agent's model the user picked; none keeps the provider's default.
    #[serde(default)]
    pub model: Option<String>,
    /// Name confirmed by the live session for the selected main model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub confirmed_model_name: Option<String>,
    /// The thought level the user picked; none keeps the provider's starting level.
    #[serde(default)]
    pub thought_level: Option<String>,
    /// Set by the live session when it could not take the thought level.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub level_fallback: Option<LevelFallback>,
    #[serde(default)]
    pub trust: Trust,
    /// Last ledger event the user marked done. A subsequent message reopens the thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub done_through: Option<u64>,
    /// Spec 61: pinned threads come first in their section.
    #[serde(default)]
    pub pinned: bool,
    /// Spec 61: an archived thread leaves the sidebar; its folder stays.
    #[serde(default)]
    pub archived: bool,
    /// The project the thread belongs to, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub member: Option<ProjectMember>,
}

impl ThreadMeta {
    pub fn select_model(&mut self, model: Option<String>) {
        if self.model != model {
            self.confirmed_model_name = None;
            self.level_fallback = None;
            self.model = model;
        }
    }

    /// Takes what the user picked in the composer.
    pub fn choose(&mut self, choice: ThreadChoice) {
        self.select_model(choice.model);
        if self.thought_level != choice.thought_level {
            self.level_fallback = None;
            self.thought_level = choice.thought_level;
        }
        self.trust = choice.trust;
    }
}

/// Where a thread stands in the sidebar (spec 61). The core works it out; the UI only shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ThreadStatus {
    /// Verification has a documented obstacle. The run is still open.
    Blocked,
    /// A question is awaiting an answer.
    Waiting,
    /// The last turn ended in an error, so nothing moves until the user steps in.
    Stuck,
    /// A turn or a worker runs.
    Running,
    /// Waiting for an available checkout or parallel slot.
    Queued,
    /// Explicitly paused, including saved quota pauses.
    Paused,
    /// An ordinary reply leaves the conversation open.
    Idle,
    /// Explicitly marked done by the user.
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub approval: Option<Approval>,
    /// The steps of a plan, so that it can be read where it is answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub steps: Option<Vec<String>>,
    /// When it was asked, so that the user sees how long it has waited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub asked_at: Option<String>,
    /// Set when the card asks several questions. `question` then only sums them up.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub set: Option<QuestionSet>,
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
    /// The project folder a separate worktree came from. None when the thread works in the project itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub origin: Option<String>,
    pub status: ThreadStatus,
    /// Questions without an answer, for the waiting count.
    pub questions: u32,
    /// The time of the thread's last ledger line, or when it was made.
    pub last_activity: String,
    /// When the user last sent a main-thread message, including queued and in-turn messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_message_at: Option<String>,
    /// What a running thread's lead is doing now, in one short line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub now: Option<String>,
    /// The first line of the error that stopped the thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub problem: Option<String>,
    /// How the last reply of a finished thread begins, or what a waiting thread said before it asked, in one short line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub result: Option<String>,
    /// When the running turn began.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub turn_started_at: Option<String>,
    /// The task list's progress while the thread runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub steps: Option<StepCount>,
    /// An idle thread whose latest message and result are older than `threads.foldDoneAfterHours`, folded away in the sidebar.
    pub older: bool,
}

impl ThreadRow {
    pub fn recency(&self) -> &str {
        self.last_message_at
            .as_deref()
            .unwrap_or(&self.meta.created_at)
    }

    pub fn fold(&mut self, before: &str) {
        self.older = self.status == ThreadStatus::Idle
            && !self.meta.pinned
            && self.recency() < before
            && self.last_activity.as_str() < before;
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
            "stopped" | "cancelled" | "canceled" | "interrupted" => Self::Stopped,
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

/// How far a thread's task list has come.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StepCount {
    pub done: u32,
    pub total: u32,
}

/// A thread whose messages contain the searched words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ThreadHit {
    pub id: String,
    /// The words around the latest match, on one line.
    pub excerpt: String,
}
