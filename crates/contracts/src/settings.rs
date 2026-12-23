//! The settings file and the sections without a module of their own.

use super::*;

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
    #[serde(default)]
    pub gate: GateSettings,
    #[serde(default)]
    pub roles: RolesSettings,
    #[serde(default)]
    pub workers: WorkersSettings,
    #[serde(default)]
    pub checks: ChecksSettings,
    #[serde(default)]
    pub threads: ThreadsSettings,
    #[serde(default)]
    pub settings: SettingsSettings,
    #[serde(default)]
    pub resources: ResourcesSettings,
    #[serde(default)]
    pub window: WindowSettings,
    #[serde(default)]
    pub media: MediaSettings,
    /// Spec 63: the models the pickers offer and the starting reasoning level, by provider.
    #[serde(default)]
    pub pickers: std::collections::BTreeMap<String, ProviderPicker>,
    /// Extra MCP servers handed to the main agent and to the roles each entry names.
    #[serde(default)]
    pub mcp_servers: Vec<ExtraMcpServer>,
    /// MCP servers from project files that the user approved, exactly as approved.
    #[serde(default)]
    pub project_servers: Vec<ApprovedServers>,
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

/// The `updates` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettings {
    /// URL of the update manifest: by default the latest GitHub release's `latest.json`. An
    /// empty string, or null, turns update checks off.
    #[serde(default = "default_endpoint")]
    pub endpoint: Option<String>,
    /// Seconds the app is open before it checks for an update.
    #[serde(default = "default_check_delay_seconds")]
    #[ts(type = "number")]
    pub check_delay_seconds: u64,
    /// Hours between later checks while the app stays open. 0 checks once.
    #[serde(default = "default_check_every_hours")]
    #[ts(type = "number")]
    pub check_every_hours: u64,
}

fn default_check_every_hours() -> u64 {
    6
}

fn default_check_delay_seconds() -> u64 {
    600
}

fn default_endpoint() -> Option<String> {
    Some(
        "https://github.com/sockulags/agent-os-harness/releases/latest/download/latest.json".into(),
    )
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self {
            endpoint: default_endpoint(),
            check_delay_seconds: default_check_delay_seconds(),
            check_every_hours: default_check_every_hours(),
        }
    }
}

/// The `workers` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WorkersSettings {
    /// Global worker capacity. Project settings may further limit a thread.
    #[serde(default = "default_max_parallel")]
    pub max_parallel: u32,
    /// Longest wait inside one `wait_workers` call. Below the shortest provider tool timeout.
    #[serde(default = "default_wait_seconds")]
    #[ts(type = "number")]
    pub wait_seconds: u64,
    /// Keep builders' worktrees after the run ends.
    #[serde(default)]
    pub keep_worktrees: bool,
}

fn default_max_parallel() -> u32 {
    4
}

fn default_wait_seconds() -> u64 {
    45
}

impl Default for WorkersSettings {
    fn default() -> Self {
        Self {
            max_parallel: default_max_parallel(),
            wait_seconds: default_wait_seconds(),
            keep_worktrees: false,
        }
    }
}

/// The `checks` settings section, usually set in a repository's `.harness/settings.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ChecksSettings {
    /// Check name to the shell command `run_check` runs in the project folder.
    #[serde(default)]
    pub commands: BTreeMap<String, String>,
    /// Lines of output `run_check` returns; the whole output is in the evidence folder.
    #[serde(default = "default_tail_lines")]
    pub tail_lines: u32,
}

fn default_tail_lines() -> u32 {
    40
}

impl Default for ChecksSettings {
    fn default() -> Self {
        Self {
            commands: BTreeMap::new(),
            tail_lines: default_tail_lines(),
        }
    }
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

/// The `probe` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProbeSettings {
    /// Exact model id for each provider's probe. Never fall back to another model.
    #[serde(default)]
    pub models: BTreeMap<String, String>,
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
            models: BTreeMap::new(),
            turn_timeout_seconds: default_turn_timeout_seconds(),
            first_output_seconds: default_first_output_seconds(),
            cancel_timeout_seconds: default_cancel_timeout_seconds(),
        }
    }
}
