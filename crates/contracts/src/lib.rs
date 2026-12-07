//! Types that cross a boundary between Harness parts: UI, ledger, settings and MCP.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// How to start one provider's ACP agent. Only the command line is provider specific.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDefinition {
    pub id: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
}

/// The `agents` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsSettings {
    /// Seconds an agent process may sit unused before Harness stops it.
    #[serde(default = "default_idle_stop_seconds")]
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

/// One reading of an agent process's resource use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSample {
    pub provider: String,
    pub pid: u32,
    pub memory_bytes: u64,
    /// CPU time the process has used since it started.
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
