use super::*;

/// The select option of one category (model, thought level) a session offers.
fn select_of(
    options: &[acp::SessionConfigOption],
    category: acp::SessionConfigOptionCategory,
) -> Option<(&acp::SessionConfigId, &acp::SessionConfigSelect)> {
    options
        .iter()
        .find_map(|option| match (&option.kind, &option.category) {
            (acp::SessionConfigKind::Select(select), Some(found)) if *found == category => {
                Some((&option.id, select))
            }
            _ => None,
        })
}

fn values_of(select: &acp::SessionConfigSelect) -> Vec<&acp::SessionConfigSelectOption> {
    match &select.options {
        acp::SessionConfigSelectOptions::Ungrouped(options) => options.iter().collect(),
        acp::SessionConfigSelectOptions::Grouped(groups) => groups
            .iter()
            .flat_map(|group| group.options.iter())
            .collect(),
        _ => Vec::new(),
    }
}

/// The values a session offers in one category, and the current one.
pub fn select_options(
    options: &[acp::SessionConfigOption],
    category: acp::SessionConfigOptionCategory,
) -> (Vec<ModelOption>, Option<String>) {
    let Some((_, select)) = select_of(options, category) else {
        return (Vec::new(), None);
    };
    let values = values_of(select)
        .into_iter()
        .map(|option| ModelOption {
            id: option.value.0.to_string(),
            name: option.name.clone(),
        })
        .collect();
    (values, Some(select.current_value.0.to_string()))
}

/// A probe or an explicit choice must not spend a turn on a different model.
pub(crate) async fn confirm_model(
    agent: &AgentConnection,
    session: &acp::SessionId,
    options: &[acp::SessionConfigOption],
    wanted: &str,
) -> Result<Option<Vec<acp::SessionConfigOption>>, String> {
    let category = acp::SessionConfigOptionCategory::Model;
    let (models, current) = select_options(options, category.clone());
    if current.as_deref() == Some(wanted) {
        return Ok(None);
    }
    if !models.iter().any(|m| m.id == wanted) {
        return Err(format!("Model {wanted} is not available. No prompt sent."));
    }
    let (_, _, updated) =
        choose_option(agent, session, options, category.clone(), Some(wanted)).await;
    let (_, selected) = select_options(updated.as_deref().unwrap_or_default(), category);
    if selected.as_deref() != Some(wanted) {
        return Err(format!("Could not confirm model {wanted}. No prompt sent."));
    }
    Ok(updated)
}

/// Sets the value `wanted` names in one category, when the agent offers it. Returns the value
/// the session runs on, if the agent says, whether it is the one wanted, and the session's
/// options after the change (a new model can offer other thought levels).
pub(crate) async fn choose_option(
    agent: &AgentConnection,
    session: &acp::SessionId,
    options: &[acp::SessionConfigOption],
    category: acp::SessionConfigOptionCategory,
    wanted: Option<&str>,
) -> (Option<String>, bool, Option<Vec<acp::SessionConfigOption>>) {
    let Some((config, select)) = select_of(options, category) else {
        return (None, false, None);
    };
    let current = select.current_value.0.to_string();
    let Some(wanted) = wanted else {
        return (Some(current), false, None);
    };
    let values = values_of(select);
    let found = values
        .iter()
        .find(|option| option.value.0.as_ref() == wanted)
        .or_else(|| {
            values
                .iter()
                .find(|option| option.name.eq_ignore_ascii_case(wanted))
        });
    let Some(found) = found else {
        return (Some(current), false, None);
    };
    let value = found.value.0.to_string();
    match agent.set_config_option(session, &config.0, &value).await {
        Ok(response) => (Some(value), true, Some(response.config_options)),
        Err(_) => (Some(current), false, None),
    }
}

pub(super) fn restricted_models(settings: &Settings, provider: &str) -> bool {
    settings
        .pickers
        .get(provider)
        .is_some_and(|picker| !picker.models.is_empty())
}
