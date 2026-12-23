//! What changes to settings may touch, their log and the settings page.

use super::*;

/// The `settings` settings section: what changes to settings may touch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSettings {
    /// Keys `change_setting` refuses, with everything under them (spec 49).
    #[serde(default = "default_locked_keys")]
    pub locked_keys: Vec<String>,
    /// Keys the main agent may not change or undo, though the user may on the settings page, so an
    /// agent cannot loosen its own gate (spec 49, rev 6).
    #[serde(default = "default_agent_locked_keys")]
    pub agent_locked_keys: Vec<String>,
}

fn default_locked_keys() -> Vec<String> {
    vec!["updates".into(), "mcp".into()]
}

fn default_agent_locked_keys() -> Vec<String> {
    vec!["gate".into(), "roles.reviewerOtherProvider".into()]
}

impl Default for SettingsSettings {
    fn default() -> Self {
        Self {
            locked_keys: default_locked_keys(),
            agent_locked_keys: default_agent_locked_keys(),
        }
    }
}

/// Which settings file a change goes to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum SettingScope {
    /// `~/.harness/settings.json`.
    #[default]
    Global,
    /// The project's `.harness/settings.json`.
    Project,
}

/// One line of `~/.harness/settings-log.jsonl` (spec 50).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingChange {
    /// Counts from 1.
    #[ts(type = "number")]
    pub id: u64,
    pub at: String,
    /// The thread whose main agent made the change; none when the user made it.
    pub thread: Option<String>,
    pub scope: SettingScope,
    /// The settings file that changed.
    pub file: String,
    /// A dotted path such as `roles.builder.provider`.
    pub key: String,
    /// The value in the file before and after, as JSON; none when the file did not set it.
    pub before: Option<String>,
    pub after: Option<String>,
    pub reason: String,
    /// The change this one undoes.
    #[ts(type = "number | null")]
    pub undoes: Option<u64>,
}

/// A log line with what the settings page needs to offer Undo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LoggedChange {
    pub change: SettingChange,
    pub can_undo: bool,
    #[ts(type = "number | null")]
    pub undone_by: Option<u64>,
}

/// One key of the effective settings, as the settings page lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingValue {
    /// A dotted path such as `workers.maxParallel`.
    pub key: String,
    /// The value as JSON.
    pub value: String,
    /// The global file sets it; otherwise it is the default.
    pub in_file: bool,
    pub locked: bool,
}

/// Spec 53: what the settings page shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPage {
    pub global_file: String,
    pub log_file: String,
    pub values: Vec<SettingValue>,
    pub command_permissions: Vec<CommandAccess>,
    /// Newest first.
    pub log: Vec<LoggedChange>,
}
