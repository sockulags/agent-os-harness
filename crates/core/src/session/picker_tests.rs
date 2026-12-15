use super::*;
use harness_contracts::ModelOption;

fn options(ids: &[&str]) -> Vec<ModelOption> {
    ids.iter()
        .map(|id| ModelOption {
            id: (*id).into(),
            name: id.to_uppercase(),
        })
        .collect()
}

#[test]
fn pickers_keep_the_chosen_models_and_an_offered_reasoning_level() {
    let choice = MainAgentChoice {
        provider: "claude".into(),
        installed: true,
        available: true,
        reason: None,
        mode: None,
        read_only_mode: None,
        models: options(&["opus", "sonnet", "haiku"]),
        default_model: None,
        thought_levels: options(&["low", "high"]),
        default_thought_level: None,
        all_models: options(&["opus", "sonnet", "haiku"]),
        reasoning: None,
    };
    let mut pickers = BTreeMap::new();
    pickers.insert(
        "claude".to_owned(),
        ProviderPicker {
            models: vec!["opus".into(), "haiku".into()],
            reasoning: Some("high".into()),
        },
    );
    let picked = with_pickers(vec![choice.clone()], &pickers);
    let ids: Vec<&str> = picked[0]
        .models
        .iter()
        .map(|model| model.id.as_str())
        .collect();
    assert_eq!(ids, ["opus", "haiku"]);
    assert_eq!(picked[0].all_models.len(), 3);
    assert_eq!(picked[0].reasoning.as_deref(), Some("high"));

    let picker = pickers.get_mut("claude").unwrap();
    picker.models = vec!["gone".into()];
    picker.reasoning = Some("xhigh".into());
    let picked = with_pickers(vec![choice], &pickers);
    assert_eq!(picked[0].models.len(), 3);
    assert_eq!(picked[0].reasoning, None);
}
