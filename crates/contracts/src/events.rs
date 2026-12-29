use super::*;

/// One thing that happened in a thread. The thread view is built from these and nothing else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ThreadEvent {
    SideQuestion {
        worker: String,
        text: String,
    },
    TaskLinks {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        plan_revision: Option<u64>,
        links: Vec<TaskLink>,
    },
    Render {
        id: String,
        title: String,
        height: u32,
    },
    RenderLog {
        id: String,
        lines: Vec<String>,
    },
    SessionStarted {
        session_id: String,
        mode: Option<String>,
    },
    UserMessage {
        text: String,
        /// Spec 68: images and files the user attached; saved under `~/.harness/media`.
        #[serde(default)]
        attachments: Vec<MediaFile>,
    },
    AgentMessage {
        text: String,
    },
    AgentThought {
        text: String,
    },
    ToolCall {
        id: String,
        title: String,
        kind: String,
        status: String,
        /// Spec 68: the files the call changed, as the agent reported them.
        #[serde(default)]
        diffs: Vec<FileDiff>,
    },
    ToolCallUpdate {
        id: String,
        status: Option<String>,
        title: Option<String>,
        #[serde(default)]
        diffs: Vec<FileDiff>,
    },
    /// Spec 68: images, videos and files the agent's last message named or sent.
    Media {
        groups: Vec<MediaGroup>,
    },
    /// The agent's task list, as ACP plan entries.
    Plan {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        plan_revision: Option<u64>,
        entries: Vec<String>,
        /// Each entry's ACP status (`pending`, `in_progress`, `completed`), in the same order;
        /// empty in ledgers from before 0.4.2.
        #[serde(default)]
        statuses: Vec<String>,
    },
    /// The agent started a helper of its own (Claude's Agent tool) rather than a Harness worker.
    /// Its status follows the tool call with the same id.
    Subagent {
        id: String,
        title: String,
    },
    /// A permission request, client file access or MCP call the gate decided.
    Gate {
        rule: String,
        subject: String,
        decision: Decision,
        reason: String,
    },
    /// A Harness MCP tool call and a short account of its result.
    ToolUse {
        tool: String,
        arguments: String,
        result: String,
    },
    StageBegun {
        run: String,
        journey: String,
        stage: String,
    },
    RunEnded {
        run: String,
    },
    Card {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        plan_revision: Option<u64>,
        id: String,
        question: String,
        options: Vec<String>,
        /// A suggestion only. Approval requires an explicit answer.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recommended: Option<String>,
        /// Spec 71: a plan the agent proposes, one step per line, before any worker starts.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        steps: Vec<String>,
        /// Set when the card asks for a permission.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        approval: Option<Approval>,
        /// Set when the card asks several questions. `question` then only sums them up.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        set: Option<QuestionSet>,
    },
    CardAnswer {
        id: String,
        answer: String,
        /// Spec 71: Harness gave the recommended answer because the user did not answer in time.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        auto: bool,
    },
    TurnEnded {
        stop_reason: String,
    },
    /// Spec 71: how full the agent's context is, as its `usage_update` says.
    Context {
        #[ts(type = "number")]
        used: u64,
        #[ts(type = "number")]
        size: u64,
    },
    /// Spec 71: the user compacted the thread: the main agent goes on in a fresh session that
    /// reads the latest messages first.
    Compacted {
        provider: String,
        /// Spec 73: Harness did it because the context was full when the user sent.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        auto: bool,
    },
    Usage {
        #[ts(type = "number")]
        input_tokens: u64,
        #[ts(type = "number")]
        output_tokens: u64,
    },
    Error {
        message: String,
    },
    /// The main agent delegated work; the worker waits for a free place.
    WorkerQueued {
        /// Explicit retry of an earlier worker, even when no task graph exists.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        retry_of: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        routing_reason: Option<String>,
        worker: String,
        role: Role,
        provider: String,
        /// Spec 59: what the worker does, in plain words, as the main agent named it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        /// Spec 59: the issue or plan unit the worker belongs to, if any.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        group: Option<String>,
    },
    /// A worker's session is up. `model` is what it runs on when the agent says so.
    WorkerStarted {
        worker: String,
        role: Role,
        provider: String,
        model: Option<String>,
        /// Whether Harness could set the model the role asks for.
        model_set: bool,
    },
    WorkerFinished {
        worker: String,
        state: WorkerState,
        report: String,
        /// Files a builder changed in its worktree, relative to the project.
        #[serde(default)]
        files: Vec<String>,
    },
    /// Spec 51: a setting changed from this thread, by its main agent or by the user's Undo.
    SettingChanged {
        change: SettingChange,
    },
    /// Spec 70: the user gave the thread another main agent; it starts a new session.
    MainAgentChanged {
        from: String,
        to: String,
    },
    /// Spec 73: a message the user sent into the running turn.
    Steered {
        text: String,
        #[serde(default)]
        attachments: Vec<MediaFile>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    Allowed,
    Blocked,
    Refused,
    /// Waiting for the user's answer on a card.
    Asked,
}

/// A ledger line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LedgerEntry {
    /// Counts from 1 in each thread.
    #[ts(type = "number")]
    pub seq: u64,
    pub at: String,
    /// The worker whose session this came from; none for the main agent and Harness itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub worker: Option<String>,
    pub event: ThreadEvent,
}
