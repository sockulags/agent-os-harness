use super::*;

/// One line of the thread view: the ledger with each tool call folded into one item and each
/// card joined with its answer. The core builds it; the UI only renders it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ThreadItem {
    Aside {
        worker: String,
        question: String,
        answer: Option<String>,
        at: String,
    },
    Render {
        id: String,
        title: String,
        height: u32,
        at: String,
    },
    User {
        text: String,
        attachments: Vec<MediaFile>,
        /// When it was sent (the ledger's time), shown on hover.
        at: String,
        /// Spec 73: it went into a running turn.
        steered: bool,
    },
    Agent {
        text: String,
        at: String,
        /// Spec 68: what the message named or sent, shown under it.
        media: Vec<MediaGroup>,
        /// Spec 68: on a turn's last message, the files the turn changed.
        diffs: Vec<FileDiff>,
    },
    Thought {
        text: String,
    },
    Tool {
        id: String,
        title: String,
        kind: String,
        status: String,
        /// Spec 68: files the call changed; the turn's last message shows them all.
        diffs: Vec<FileDiff>,
    },
    HarnessTool {
        tool: String,
        arguments: String,
        result: String,
    },
    /// The steps between two messages, folded: `summary` counts them.
    Activity {
        summary: String,
        steps: Vec<ThreadItem>,
    },
    /// Spec 45 rev 6: a finished turn's work, folded under one line above its last message.
    Turn {
        summary: String,
        items: Vec<ThreadItem>,
        /// Spec 70: how long the turn ran and what it spent, when the ledger knows.
        #[ts(type = "number | null")]
        seconds: Option<u64>,
        #[ts(type = "number")]
        input_tokens: u64,
        #[ts(type = "number")]
        output_tokens: u64,
    },
    /// Spec 70: from here on the thread has another main agent.
    AgentChanged {
        from: String,
        to: String,
    },
    Gate {
        rule: String,
        subject: String,
        decision: Decision,
        reason: String,
    },
    Stage {
        run: String,
        journey: String,
        stage: String,
    },
    RunEnded {
        run: String,
    },
    Card {
        id: String,
        question: String,
        options: Vec<String>,
        answer: Option<String>,
        /// Spec 69: the user closed it without answering.
        dismissed: bool,
        /// Spec 71: when it was asked.
        at: String,
        /// Spec 71: the option the agent recommends.
        recommended: Option<String>,
        /// Spec 71: a proposed plan's steps; empty for a plain question.
        steps: Vec<String>,
        /// Spec 71: Harness answered with the recommendation after the user's time ran out.
        auto: bool,
        /// Set when the card asks for a permission.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        approval: Option<Approval>,
        /// Set when the card asks several questions. `question` then only sums them up.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        set: Option<QuestionSet>,
    },
    /// Spec 71: the main agent went on in a fresh session from here.
    Compacted {
        provider: String,
        /// Spec 73: Harness did it because the context was full.
        auto: bool,
    },
    TurnEnded {
        stop_reason: String,
    },
    Error {
        message: String,
    },
    /// Spec 51: a settings change, with Undo until a later change in this thread undoes it.
    Setting {
        change: SettingChange,
        #[ts(type = "number | null")]
        undone_by: Option<u64>,
    },
}
