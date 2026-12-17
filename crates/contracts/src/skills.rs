use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Metadata only. The instructions are read on demand.
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub source: String,
    pub enabled: bool,
    pub versions: u32,
    pub draft: bool,
    pub github: Option<SkillRepo>,
}

#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SkillRepo {
    pub repository: String,
    pub branch: String,
    pub folder: String,
    pub commit: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum SkillChange {
    Save {
        name: String,
        markdown: String,
    },
    Enable {
        id: String,
        enabled: bool,
    },
    Restore {
        name: String,
        version: u32,
    },
    Publish {
        name: String,
        markdown: String,
    },
    Discard {
        name: String,
    },
    Install {
        repository: String,
        branch: String,
        folder: String,
    },
}
