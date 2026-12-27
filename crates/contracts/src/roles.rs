use super::*;

/// A worker's kind of task, as the agent-os beta's `roles.md` names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Reader,
    Builder,
    Verifier,
    Reviewer,
    Judge,
}

impl Role {
    pub const ALL: [Role; 5] = [
        Role::Reader,
        Role::Builder,
        Role::Verifier,
        Role::Reviewer,
        Role::Judge,
    ];

    /// The name the beta uses, also the file name under `workers/`.
    pub fn name(self) -> &'static str {
        match self {
            Role::Reader => "reader",
            Role::Builder => "builder",
            Role::Verifier => "verifier",
            Role::Reviewer => "reviewer",
            Role::Judge => "judge",
        }
    }

    pub fn from_name(name: &str) -> Option<Role> {
        Role::ALL.into_iter().find(|role| role.name() == name)
    }
}

/// Where one role runs. Both fields are optional: no provider means the main agent's provider,
/// no model means the provider's default.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RoleSetting {
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

/// The `roles` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RolesSettings {
    /// Optional reserve models, keyed by role and approved in the user's global settings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reserve_models: Option<std::collections::BTreeMap<String, RoleSetting>>,
    /// An explicit list also defines fallback order. Empty blocks all providers.
    #[serde(default)]
    pub allowed_providers: Option<Vec<String>>,
    #[serde(default)]
    pub reader: Option<RoleSetting>,
    #[serde(default)]
    pub builder: Option<RoleSetting>,
    #[serde(default)]
    pub verifier: Option<RoleSetting>,
    #[serde(default)]
    pub reviewer: Option<RoleSetting>,
    #[serde(default)]
    pub judge: Option<RoleSetting>,
    /// A reviewer may not run on the provider of a builder in the same run.
    #[serde(default = "default_true")]
    pub reviewer_other_provider: bool,
}

impl Default for RolesSettings {
    fn default() -> Self {
        Self {
            reserve_models: None,
            allowed_providers: None,
            reader: None,
            builder: None,
            verifier: None,
            reviewer: None,
            judge: None,
            reviewer_other_provider: true,
        }
    }
}

impl RolesSettings {
    pub fn get(&self, role: Role) -> Option<&RoleSetting> {
        match role {
            Role::Reader => self.reader.as_ref(),
            Role::Builder => self.builder.as_ref(),
            Role::Verifier => self.verifier.as_ref(),
            Role::Reviewer => self.reviewer.as_ref(),
            Role::Judge => self.judge.as_ref(),
        }
    }
}
