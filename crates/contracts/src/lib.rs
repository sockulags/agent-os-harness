//! Types that cross a boundary between Harness parts: UI, ledger, settings and MCP.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// How to start one provider's ACP agent. Only the command line is provider specific.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDefinition {
    pub id: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Shown when the agent says it is not signed in.
    #[serde(default)]
    pub login_hint: Option<String>,
}

/// The `agents` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AgentsSettings {
    /// Seconds an agent process may sit unused before Harness stops it.
    #[serde(default = "default_idle_stop_seconds")]
    #[ts(type = "number")]
    pub idle_stop_seconds: u64,
}

fn default_idle_stop_seconds() -> u64 {
    300
}

impl Default for AgentsSettings {
    fn default() -> Self {
        Self {
            idle_stop_seconds: default_idle_stop_seconds(),
        }
    }
}

/// What a thread is, kept beside its ledger.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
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
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    Allowed,
    Refused,
    /// Waiting for Lucas's answer on a card.
    Asked,
}

/// One thing that happened in a thread. The thread view is built from these and nothing else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ThreadEvent {
    SessionStarted {
        session_id: String,
        mode: Option<String>,
    },
    UserMessage {
        text: String,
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
    },
    ToolCallUpdate {
        id: String,
        status: Option<String>,
        title: Option<String>,
    },
    /// The agent's task list, as ACP plan entries.
    Plan {
        entries: Vec<String>,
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
        id: String,
        question: String,
        options: Vec<String>,
    },
    CardAnswer {
        id: String,
        answer: String,
    },
    TurnEnded {
        stop_reason: String,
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
    pub event: ThreadEvent,
}

/// The `updates` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettings {
    /// URL of the update manifest. Without one the app never checks for updates.
    #[serde(default)]
    pub endpoint: Option<String>,
    /// Seconds the app is open before it checks for an update.
    #[serde(default = "default_check_delay_seconds")]
    #[ts(type = "number")]
    pub check_delay_seconds: u64,
}

fn default_check_delay_seconds() -> u64 {
    600
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self {
            endpoint: None,
            check_delay_seconds: default_check_delay_seconds(),
        }
    }
}

/// Harness's settings file, `settings.json` in the Harness home folder. Every section and value
/// is optional; missing ones take their defaults.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub agents: AgentsSettings,
    #[serde(default)]
    pub probe: ProbeSettings,
    #[serde(default)]
    pub updates: UpdateSettings,
    #[serde(default)]
    pub mcp: McpSettings,
    #[serde(default)]
    pub agent_os: AgentOsSettings,
}

/// The `mcp` settings section: Harness's own MCP server for agents.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct McpSettings {
    /// Port on 127.0.0.1; 0 lets the system pick a free one.
    #[serde(default)]
    pub port: u16,
}

/// The `agentOs` settings section.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AgentOsSettings {
    /// The agent-os beta folder, the one holding `skills/work/`.
    #[serde(default)]
    pub path: Option<String>,
}

/// The `probe` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProbeSettings {
    /// Longest wait for one prompt to finish.
    #[serde(default = "default_turn_timeout_seconds")]
    #[ts(type = "number")]
    pub turn_timeout_seconds: u64,
    /// Longest wait for the first streamed output before the cancel check cancels anyway.
    #[serde(default = "default_first_output_seconds")]
    #[ts(type = "number")]
    pub first_output_seconds: u64,
    /// Longest wait for a prompt to end after `session/cancel`.
    #[serde(default = "default_cancel_timeout_seconds")]
    #[ts(type = "number")]
    pub cancel_timeout_seconds: u64,
}

fn default_turn_timeout_seconds() -> u64 {
    180
}

fn default_first_output_seconds() -> u64 {
    5
}

fn default_cancel_timeout_seconds() -> u64 {
    15
}

impl Default for ProbeSettings {
    fn default() -> Self {
        Self {
            turn_timeout_seconds: default_turn_timeout_seconds(),
            first_output_seconds: default_first_output_seconds(),
            cancel_timeout_seconds: default_cancel_timeout_seconds(),
        }
    }
}

/// The nine probe checks, in the order the matrix shows them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CheckId {
    Start,
    Prompt,
    Usage,
    Write,
    ReadOnly,
    Cancel,
    Resume,
    GateRefusedWrite,
    McpTool,
}

impl CheckId {
    pub const ALL: [CheckId; 9] = [
        CheckId::Start,
        CheckId::Prompt,
        CheckId::Usage,
        CheckId::Write,
        CheckId::ReadOnly,
        CheckId::Cancel,
        CheckId::Resume,
        CheckId::GateRefusedWrite,
        CheckId::McpTool,
    ];

    pub fn title(self) -> &'static str {
        match self {
            CheckId::Start => "Starts and initializes",
            CheckId::Prompt => "Prompt and streaming",
            CheckId::Usage => "Usage reporting",
            CheckId::Write => "Writes in write mode",
            CheckId::ReadOnly => "Read-only enforced",
            CheckId::Cancel => "Cancel",
            CheckId::Resume => "Resume after restart",
            CheckId::GateRefusedWrite => "Gate-refused write never reaches disk",
            CheckId::McpTool => "Calls a Harness MCP tool",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CheckStatus {
    Pass,
    Fail,
    Unsupported,
    Error,
    NotReached,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub id: CheckId,
    pub title: String,
    pub status: CheckStatus,
    pub detail: String,
    #[ts(type = "number | null")]
    pub ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ProviderStatus {
    Ready,
    NotInstalled,
    NotSignedIn,
    Error,
}

/// What the probe found for one provider.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderReport {
    pub provider: String,
    pub command: String,
    pub status: ProviderStatus,
    pub status_detail: String,
    /// Adapter name and version from `initialize`.
    pub agent: Option<String>,
    pub protocol_version: Option<u16>,
    pub load_session: bool,
    pub modes: Vec<String>,
    /// The agent mode in which the gate saw and stopped the refused write. Harness must run
    /// write turns in this mode. Absent when no mode let the gate stop it.
    pub gate_mode: Option<String>,
    pub checks: Vec<CheckResult>,
    #[ts(type = "number | null")]
    pub peak_memory_bytes: Option<u64>,
    #[ts(type = "number | null")]
    pub cpu_time_ms: Option<u64>,
}

/// The dated result of one `harness probe` run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityMatrix {
    pub date: String,
    pub os: String,
    pub harness_version: String,
    pub providers: Vec<ProviderReport>,
}

/// One reading of an agent process's resource use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSample {
    pub provider: String,
    pub pid: u32,
    #[ts(type = "number")]
    pub memory_bytes: u64,
    /// CPU time the process has used since it started.
    #[ts(type = "number")]
    pub cpu_time_ms: u64,
    /// Share of one core used since the previous sample; absent on the first sample.
    pub cpu_percent: Option<f32>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agents_settings_default_when_missing() {
        let parsed: AgentsSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed.idle_stop_seconds, 300);
        let parsed: AgentsSettings = serde_json::from_str(r#"{"idleStopSeconds":5}"#).unwrap();
        assert_eq!(parsed.idle_stop_seconds, 5);
    }
}
