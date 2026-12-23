use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderReport {
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub launch_id: Option<String>,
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
    /// Mode in which the probe observed a blocked write with all permissions refused.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub read_only_mode: Option<String>,
    /// The models `session/new` offered, and the one it started on.
    #[serde(default)]
    pub models: Vec<ModelOption>,
    #[serde(default)]
    pub default_model: Option<String>,
    /// The thought levels (reasoning effort) `session/new` offered, and its default.
    #[serde(default)]
    pub thought_levels: Vec<ModelOption>,
    #[serde(default)]
    pub default_thought_level: Option<String>,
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
