//! The providers, models and thought levels the pickers offer.

use super::*;

/// A value an agent offers for a model or a thought level, from its `session/new` config
/// options.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ModelOption {
    pub id: String,
    pub name: String,
}

/// A provider as the new-thread picker offers it for main agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MainAgentChoice {
    pub provider: String,
    /// False when the probe found its command missing: the new-thread picker leaves it out.
    pub installed: bool,
    pub available: bool,
    /// Why it cannot be picked, when it cannot.
    pub reason: Option<String>,
    /// The mode its write turns run in, from the probe.
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub read_only_mode: Option<String>,
    /// The models the probe saw it offer, and its default.
    pub models: Vec<ModelOption>,
    pub default_model: Option<String>,
    /// The thought levels the probe saw it offer, and its default.
    pub thought_levels: Vec<ModelOption>,
    pub default_thought_level: Option<String>,
    /// Spec 63: every model the probe saw, for the Providers page; `models` holds the ones
    /// the user keeps in the pickers.
    pub all_models: Vec<ModelOption>,
    /// Spec 63: the thought level a thread starts on when it has not picked one; none keeps
    /// the provider's default.
    pub reasoning: Option<String>,
}

/// Spec 63: what the pickers offer for one provider (`pickers.<provider>` in settings).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPicker {
    /// The models to offer; empty offers every model the probe saw.
    #[serde(default)]
    pub models: Vec<String>,
    /// The thought level for a thread that has not picked one.
    #[serde(default)]
    pub reasoning: Option<String>,
}
