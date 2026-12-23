use crate::Role;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The `resources` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ResourcesSettings {
    /// Spec 56: seconds between samples while the resources page is open.
    #[serde(default = "default_sample_seconds")]
    #[ts(type = "number")]
    pub sample_seconds: u64,
}

fn default_sample_seconds() -> u64 {
    2
}

impl Default for ResourcesSettings {
    fn default() -> Self {
        Self {
            sample_seconds: default_sample_seconds(),
        }
    }
}

/// What a row of the resources page is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ResourceKind {
    Harness,
    MainAgent,
    Worker,
}

/// Spec 56: one running process and what it uses.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ResourceRow {
    pub kind: ResourceKind,
    pub pid: u32,
    pub provider: Option<String>,
    pub thread: Option<String>,
    pub thread_title: Option<String>,
    pub worker: Option<String>,
    pub role: Option<Role>,
    #[ts(type = "number")]
    pub memory_bytes: u64,
    /// Share of one core since the previous sample; absent on the first.
    pub cpu_percent: Option<f32>,
}

/// Spec 56: the resources page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Resources {
    pub rows: Vec<ResourceRow>,
    /// Windows private bytes for Harness itself and each live agent tree.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub private_agent_trees: Option<bool>,
    #[ts(type = "number")]
    pub sample_seconds: u64,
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
