use super::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RepeatedFailure {
    pub title: String,
    pub count: u32,
    pub worker: Option<String>,
}

/// Everything the thread view shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadView {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub uncertain: Option<Vec<WaitingMessage>>,
    /// Harness closed while the agent waited for a permission. That question cannot be answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub question_lost: Option<bool>,
    /// This thread works in its own persistent checkout.
    pub isolated_worktree: bool,
    /// Only available while the accepted patch still belongs to the open session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub undo_builder: Option<String>,
    #[serde(default = "threads::default_history_page_size")]
    pub history_page_size: u32,
    pub render_max_height: u32,
    pub meta: ThreadMeta,
    pub items: Vec<ThreadItem>,
    /// The main agent's latest task list.
    pub plan: Vec<PlanStep>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub graph: Option<Vec<GraphNode>>,
    /// Helpers the main agent started with its own tool, outside Harness's workers.
    pub subagents: Vec<SubagentRow>,
    /// The workers of every run in the thread, in the order they were delegated.
    pub workers: Vec<WorkerRow>,
    pub run: RunState,
    pub turn_running: bool,
    pub queued: Vec<String>,
    #[serde(default)]
    pub queue_revision: u32,
    /// This session will deliver the pending messages by itself once this is over.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub waits_for: Option<QueueWait>,
    /// Spec 68: how many thumbnails a row of images shows before "+N" (`media.thumbnails`).
    pub thumbnails: u32,
    #[ts(type = "number")]
    pub input_tokens: u64,
    #[ts(type = "number")]
    pub output_tokens: u64,
    /// Spec 69: what the main agent is writing or thinking now, before it reaches the ledger.
    pub live: Option<LiveText>,
    /// Spec 69: the step the unfinished turn is on, in a few words.
    pub now: Option<String>,
    /// Spec 69: when the unfinished turn began (the user's message), for its running time.
    pub turn_started_at: Option<String>,
    /// Number of data rows shown in file previews.
    pub table_rows: u32,
    /// Spec 70: pasted text this many lines long goes as a file (`media.pasteAsFileLines`).
    pub paste_as_file_lines: u32,
    /// Spec 71: how full the main agent's context is, when its provider says.
    pub context: Option<ContextUse>,
    /// Spec 71: Harness closed in the middle of a turn or of running workers; Continue picks
    /// the work up.
    pub interrupted: bool,
    /// Spec 71: the latest line in the ledger, of the main agent or a worker.
    pub last_activity_at: Option<String>,
    /// Spec 71: the thread runs but nothing happened for `threads.stallMinutes`.
    pub stalled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub repeated_failure: Option<RepeatedFailure>,
    /// Spec 73: what Send does while the turn runs (`threads.followUp`); Ctrl+Enter does the
    /// other.
    pub follow_up: FollowUp,
}

/// Spec 71: tokens in the main agent's context, of the window's size.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ContextUse {
    #[ts(type = "number")]
    pub used: u64,
    #[ts(type = "number")]
    pub size: u64,
}

/// Spec 69: words on their way, joined from the agent's chunks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LiveText {
    /// Thinking rather than the reply.
    pub thought: bool,
    pub text: String,
}

/// Spec 69: the `thread-live` event: a thread's words on their way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadLive {
    pub id: String,
    pub live: LiveText,
}
