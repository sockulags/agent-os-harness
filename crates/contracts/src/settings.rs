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
    #[serde(default)]
    pub dictation: DictationSettings,
    #[serde(default)]
    pub addons: AddonsSettings,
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
#[serde(default, rename_all = "camelCase")]
pub struct AgentsSettings {
    /// Seconds an agent process may sit unused before Harness stops it.
    #[ts(type = "number")]
    pub idle_stop_seconds: u64,
}

impl Default for AgentsSettings {
    fn default() -> Self {
        Self {
            idle_stop_seconds: 300,
        }
    }
}

/// The `addons` settings section: what the user has added to the work with code. Each add-on is
/// off until the user turns it on.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default, rename_all = "camelCase")]
pub struct AddonsSettings {
    /// Presentations: the `slides` skill, slides beside the thread, and PowerPoint in and out.
    pub slides: bool,
    /// A panel that listens while the user thinks aloud, takes notes and passes on what they ask for.
    pub hands_free: bool,
}

/// The `updates` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default, rename_all = "camelCase")]
pub struct UpdateSettings {
    /// URL of the update manifest: by default the latest GitHub release's `latest.json`. An
    /// empty string, or null, turns update checks off.
    pub endpoint: Option<String>,
    /// Seconds the app is open before it checks for an update.
    #[ts(type = "number")]
    pub check_delay_seconds: u64,
    /// Hours between later checks while the app stays open. 0 checks once.
    #[ts(type = "number")]
    pub check_every_hours: u64,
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
            check_delay_seconds: 600,
            check_every_hours: 6,
        }
    }
}

/// The `workers` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default, rename_all = "camelCase")]
pub struct WorkersSettings {
    /// Global worker capacity. Project settings may further limit a thread.
    pub max_parallel: u32,
    /// Longest wait inside one `wait_workers` call. Below the shortest provider tool timeout.
    #[ts(type = "number")]
    pub wait_seconds: u64,
    /// Keep builders' worktrees after the run ends.
    pub keep_worktrees: bool,
}

impl Default for WorkersSettings {
    fn default() -> Self {
        Self {
            max_parallel: 4,
            wait_seconds: 45,
            keep_worktrees: false,
        }
    }
}

/// The `checks` settings section, usually set in a repository's `.harness/settings.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default, rename_all = "camelCase")]
pub struct ChecksSettings {
    /// Check name to the shell command `run_check` runs in the project folder.
    pub commands: BTreeMap<String, String>,
    /// Lines of output `run_check` returns; the whole output is in the evidence folder.
    pub tail_lines: u32,
}

impl Default for ChecksSettings {
    fn default() -> Self {
        Self {
            commands: BTreeMap::new(),
            tail_lines: 40,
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
#[serde(default, rename_all = "camelCase")]
pub struct ProbeSettings {
    /// Exact model id for each provider's probe. Never fall back to another model.
    pub models: BTreeMap<String, String>,
    /// Longest wait for one prompt to finish.
    #[ts(type = "number")]
    pub turn_timeout_seconds: u64,
    /// Longest wait for the first streamed output before the cancel check cancels anyway.
    #[ts(type = "number")]
    pub first_output_seconds: u64,
    /// Longest wait for a prompt to end after `session/cancel`.
    #[ts(type = "number")]
    pub cancel_timeout_seconds: u64,
}

impl Default for ProbeSettings {
    fn default() -> Self {
        Self {
            models: BTreeMap::new(),
            turn_timeout_seconds: 180,
            first_output_seconds: 5,
            cancel_timeout_seconds: 15,
        }
    }
}

#[test]
fn old_sections_keep_their_defaults_and_respect_explicit_values() {
    let empty: Settings = serde_json::from_str(
        r#"{"agents":{},"updates":{},"workers":{},"checks":{},"probe":{},"threads":{},"resources":{},"media":{}}"#,
    ).unwrap();
    assert_eq!(empty, Settings::default());
    assert_eq!(empty.threads.max_parallel, 3);
    let partial: Settings = serde_json::from_str(
        r#"{"updates":{"endpoint":null},"media":{"thumbnails":0},"threads":{"notify":false}}"#,
    )
    .unwrap();
    assert_eq!(partial.updates.endpoint, None);
    assert_eq!(partial.updates.check_every_hours, 6);
    assert_eq!(
        partial.media,
        MediaSettings {
            thumbnails: 0,
            ..Default::default()
        }
    );
    assert_eq!(
        partial.threads,
        ThreadsSettings {
            notify: false,
            ..Default::default()
        }
    );
}
