//! Types that cross a boundary between Harness parts: UI, ledger, settings and MCP.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

mod agent_os;
mod audience;
mod automations;
mod backup;
mod checkpoints;
mod composer;
mod dictation;
mod events;
mod folders;
mod gate;
mod history;
mod media;
mod pickers;
mod probe;
mod project_context;
mod project_git;
mod project_memory;
mod projects;
mod provider;
/// What the probe found for one provider.
mod provider_report;
mod questions;
mod remote;
mod resources;
mod review;
mod roles;
mod run_decision;
mod run_record;
mod servers;
mod settings;
mod settings_change;
pub mod settings_form;
mod sidebar;
mod skills;
mod storage;
mod tasks;
mod think;
mod thread_files;
mod thread_item;
mod thread_list;
mod thread_view;
mod threads;
mod token_use;
mod versions;
mod viewer;
mod window;
mod workers;

pub use dictation::{
    DictationLanguage, DictationSettings, LargeSpeech, LargeSpeechStep, SwedishEngine,
};
pub use events::{Decision, LedgerEntry, ThreadEvent};
pub use provider_report::{CapabilityMatrix, ProviderReport};
pub use roles::{Role, RoleSetting, RolesSettings};
pub use servers::{ApprovedServers, ExtraMcpServer, McpTarget};
pub use threads::{FollowUp, ThreadsSettings};
pub use window::{WindowMaterial, WindowSettings, WindowShell};
pub use {
    agent_os::*, audience::*, automations::*, backup::*, checkpoints::*, composer::*, folders::*,
    gate::*, history::*, media::*, pickers::*, probe::*, project_context::*, project_git::*,
    project_memory::*, projects::*, provider::*, questions::*, remote::*, resources::*, review::*,
    run_decision::*, run_record::*, settings::*, settings_change::*, sidebar::*, skills::*,
    storage::*, tasks::*, think::*, thread_files::*, thread_item::*, thread_list::*,
    thread_view::*, token_use::*, versions::*, viewer::*, workers::*,
};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

fn default_true() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_auto_answer_preferences_are_ignored_and_not_offered() {
        let settings: ThreadsSettings =
            serde_json::from_str(r#"{"autoAnswerMinutes": 1, "stallMinutes": 8}"#).unwrap();
        assert_eq!(settings.stall_minutes, 8);
        let visible = serde_json::to_value(settings).unwrap();
        assert!(visible.get("autoAnswerMinutes").is_none());
    }

    #[test]
    fn agents_settings_default_when_missing() {
        let parsed: AgentsSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed.idle_stop_seconds, 300);
        let parsed: AgentsSettings = serde_json::from_str(r#"{"idleStopSeconds":5}"#).unwrap();
        assert_eq!(parsed.idle_stop_seconds, 5);
    }
}
