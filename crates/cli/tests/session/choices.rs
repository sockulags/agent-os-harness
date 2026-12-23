use super::*;

#[tokio::test]
async fn normal_chat_still_requires_a_provider_with_verified_permissions() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.legacy_workflow = false;
    deps.settings.agent_os.path = None;
    deps.probe = Some(matrix(vec![report("fake", None, CheckStatus::Pass)]));
    let error = ThreadSession::start(deps, "fake", None, "hi")
        .await
        .err()
        .unwrap();
    assert!(
        error
            .to_string()
            .contains("no mode in which Harness sees its writes"),
        "{error}"
    );
}

#[test]
fn the_picker_says_why_a_provider_cannot_be_main_agent() {
    let providers = vec![
        fake(Path::new(".")),
        ProviderDefinition {
            id: "nomcp".into(),
            ..fake(Path::new("."))
        },
        ProviderDefinition {
            id: "unprobed".into(),
            ..fake(Path::new("."))
        },
    ];
    let probe = matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("nomcp", Some("default"), CheckStatus::Fail),
    ]);
    let choices = main_agent_choices(Some(&probe), &providers);
    assert!(choices[0].available);
    assert_eq!(choices[0].mode.as_deref(), Some("default"));
    assert!(choices[1].reason.as_deref().unwrap().contains("MCP"));
    assert!(
        choices[2]
            .reason
            .as_deref()
            .unwrap()
            .contains("has not checked")
    );
}

#[tokio::test]
async fn spec_46_the_picked_model_and_thought_level_are_set_on_start_and_after_a_restart() {
    let world = World::new();
    let deps = world.harness().await;
    let (session, _) = ThreadSession::start_with(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "which model\nwhich effort",
        ThreadChoice {
            model: Some("strong".into()),
            thought_level: Some("high".into()),
            trust: Trust::Full,
        },
    )
    .await
    .unwrap();
    let id = session.id();
    let meta = deps.store().open(&id).unwrap().meta().clone();
    assert_eq!(meta.model.as_deref(), Some("strong"));
    assert_eq!(meta.thought_level.as_deref(), Some("high"));
    assert_eq!(meta.trust, Trust::Full);
    session.close().await;

    let deps = world.harness().await;
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    session.send("which model\nwhich effort").await.unwrap();
    session.close().await;
    let replies: Vec<String> = deps
        .store()
        .open(&id)
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .filter_map(|entry| match entry.event {
            ThreadEvent::AgentMessage { text } => Some(text),
            _ => None,
        })
        .filter(|text| text.starts_with("model:"))
        .collect();
    // The fake streams both answers as chunks of one message.
    assert_eq!(
        replies,
        ["model: strongeffort: high", "model: strongeffort: high"]
    );
}

#[tokio::test]
async fn spec_58_a_choice_made_in_the_thread_holds_from_the_next_turn() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, _) = ThreadSession::start_with(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "which model",
        ThreadChoice::default(),
    )
    .await
    .unwrap();
    let id = session.id();
    let picked = ThreadChoice {
        model: Some("strong".into()),
        thought_level: Some("high".into()),
        trust: Trust::Ask,
    };
    session.choice_slot().set(picked.clone());
    // The view shows the pick at once; the gate and the agent take it when the turn starts.
    let view = session.view().unwrap();
    assert_eq!(view.meta.model.as_deref(), Some("strong"));
    assert_eq!(view.meta.trust, Trust::Ask);
    assert_eq!(session.hub().trust(), Trust::Standard);

    session.send("which model\nwhich effort").await.unwrap();
    assert!(session.choice_slot().peek().is_none());
    assert_eq!(session.hub().trust(), Trust::Ask);
    session.close().await;

    let thread = deps.store().open(&id).unwrap();
    let meta = thread.meta().clone();
    assert_eq!(
        (meta.model, meta.thought_level, meta.trust),
        (picked.model, picked.thought_level, picked.trust)
    );
    let replies: Vec<String> = thread
        .replay()
        .unwrap()
        .into_iter()
        .filter_map(|entry| match entry.event {
            ThreadEvent::AgentMessage { text } => Some(text),
            _ => None,
        })
        .filter(|text| text.starts_with("model:"))
        .collect();
    assert_eq!(replies, ["model: standard", "model: strongeffort: high"]);
}
