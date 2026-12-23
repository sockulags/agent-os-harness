//! The agents, models and reasoning levels the pickers offer.
use super::*;

/// Spec 14 and 18: which providers can be the main agent, and why not.
pub fn main_agent_choices(
    probe: Option<&CapabilityMatrix>,
    providers: &[ProviderDefinition],
) -> Vec<MainAgentChoice> {
    providers
        .iter()
        .map(|provider| {
            let report = probe.and_then(|matrix| {
                matrix
                    .providers
                    .iter()
                    .find(|report| report.provider == provider.id)
            });
            let reason = match report {
                None => Some("Harness has not tested it yet".to_owned()),
                Some(report) if report.status != ProviderStatus::Ready => Some(format!(
                    "the last test found a problem: {}",
                    report.status_detail
                )),
                Some(report) if harness_acp::is_antigravity(provider)
                    && !crate::antigravity::work_verified(provider, report) =>
                    Some("Choose Test Gemini to verify file and command permissions for the current CLI.".into()),
                Some(report) if report.gate_mode.is_none() => Some(
                    "it may change files without asking, and the last test found no way for Harness to stop that"
                        .to_owned(),
                ),
                Some(report)
                    if !report.checks.iter().any(|check| {
                        check.id == CheckId::McpTool && check.status == CheckStatus::Pass
                    }) =>
                {
                    Some("it could not use Harness's tools in the last test".to_owned())
                }
                Some(_) => None,
            };
            MainAgentChoice {
                provider: provider.id.clone(),
                installed: report
                    .is_none_or(|report| report.status != ProviderStatus::NotInstalled),
                available: reason.is_none(),
                reason,
                mode: report.and_then(|report| report.gate_mode.clone()),
                read_only_mode: report.and_then(|r| selection::verified_mode(r, provider)),
                models: report
                    .map(|report| report.models.clone())
                    .unwrap_or_default(),
                default_model: report.and_then(|report| report.default_model.clone()),
                thought_levels: report
                    .map(|report| report.thought_levels.clone())
                    .unwrap_or_default(),
                default_thought_level: report
                    .and_then(|report| report.default_thought_level.clone()),
                all_models: report
                    .map(|report| report.models.clone())
                    .unwrap_or_default(),
                reasoning: None,
            }
        })
        .collect()
}

/// Spec 63: the choices as the pickers offer them: only the models the user keeps, and the
/// reasoning level they set for the provider, when the provider offers it.
pub fn with_pickers(
    mut choices: Vec<MainAgentChoice>,
    pickers: &BTreeMap<String, ProviderPicker>,
) -> Vec<MainAgentChoice> {
    for choice in &mut choices {
        if let Some(picker) = pickers.get(&choice.provider) {
            apply_picker(choice, picker);
            if choice.models.is_empty() {
                choice.models.clone_from(&choice.all_models);
            }
        }
    }
    choices
}

pub fn worker_choices(
    probe: Option<&CapabilityMatrix>,
    providers: &[ProviderDefinition],
    pickers: &BTreeMap<String, ProviderPicker>,
) -> Vec<MainAgentChoice> {
    let mut choices = main_agent_choices(probe, providers);
    for choice in &mut choices {
        if let Some(picker) = pickers.get(&choice.provider) {
            apply_picker(choice, picker);
            if choice.available && !picker.models.is_empty() && choice.models.is_empty() {
                choice.available = false;
                choice.reason = Some("None of the configured models are available.".into());
            }
        }
    }
    choices
}

fn apply_picker(choice: &mut MainAgentChoice, picker: &ProviderPicker) {
    if !picker.models.is_empty() {
        choice
            .models
            .retain(|model| picker.models.contains(&model.id));
    }
    choice.reasoning = picker.reasoning.clone().filter(|level| {
        choice
            .thought_levels
            .iter()
            .any(|offered| &offered.id == level)
    });
}

/// Spec 63: the reasoning level the user set for a provider, if any.
pub fn reasoning_for(settings: &Settings, provider: &str) -> Option<String> {
    settings
        .pickers
        .get(provider)
        .and_then(|picker| picker.reasoning.clone())
}
