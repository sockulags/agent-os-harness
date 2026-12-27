use super::*;

#[tokio::test]
async fn unavailable_explicit_main_model_is_not_silently_substituted() {
    let world = World::new();
    let result = ThreadSession::start_with(
        world.harness().await,
        "fake",
        Some(world.project.clone()),
        "which model",
        ThreadChoice {
            model: Some("missing".into()),
            ..ThreadChoice::default()
        },
    )
    .await;
    assert!(
        matches!(result,Err(SessionError::NotPickable{reason,..}) if reason.contains("No prompt sent"))
    );
}

#[tokio::test]
async fn progress_during_a_word_keeps_the_whole_markdown_reply() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.legacy_workflow = false;
    let (session,_) = ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()),
       "diff form\nsay Install\ncontext 11 100\nsay ation\nbackground progress\ntask progress\nsay en **fungerar**.").await.unwrap();
    let events = deps.store().entries(&session.id()).unwrap();
    let replies: Vec<_> = events
        .iter()
        .filter_map(|row| match &row.event {
            ThreadEvent::AgentMessage { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(replies, ["Installationen **fungerar**."]);
    assert_eq!(session.view().unwrap().context.unwrap().used, 11);
}

#[tokio::test]
async fn picks_the_named_model_when_the_default_id_changes_on_resume() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.legacy_workflow = false;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_MODEL_ALIAS".into(), "1".into());
    deps.probe.as_mut().unwrap().providers[0].models = vec![harness_contracts::ModelOption {
        id: "default".into(),
        name: "Opus".into(),
    }];
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    session.choice_slot().set(ThreadChoice {
        model: Some("default".into()),
        ..Default::default()
    });
    session.send("which model").await.unwrap();
    let entries = deps.store().entries(&session.id()).unwrap();
    assert!(
        entries
            .iter()
            .any(|e| matches!(&e.event,ThreadEvent::AgentMessage{text} if text=="model: strong"))
    );
    assert_eq!(
        session.view().unwrap().meta.model.as_deref(),
        Some("strong")
    );
    assert_eq!(
        deps.store()
            .meta(&session.id())
            .unwrap()
            .confirmed_model_name
            .as_deref(),
        Some("Opus")
    );
    let id = session.id();
    session.close().await;
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    session.send("model fallback").await.unwrap();
    assert!(
        deps.store().entries(&session.id()).unwrap().iter().any(
            |e| matches!(&e.event,ThreadEvent::Error{message} if message.contains("standard"))
        )
    );
    session.send("which model").await.unwrap();
    assert_eq!(
        deps.store()
            .entries(&session.id())
            .unwrap()
            .iter()
            .filter(|e| matches!(&e.event,ThreadEvent::AgentMessage{text} if text=="model: strong"))
            .count(),
        2
    );
}

#[tokio::test]
async fn changing_effort_cannot_silently_reset_the_selected_model() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_RESET_MODEL".into(), "1".into());
    let result = ThreadSession::start_with(
        deps,
        "fake",
        Some(world.project.clone()),
        "which model",
        ThreadChoice {
            model: Some("strong".into()),
            thought_level: Some("high".into()),
            ..Default::default()
        },
    )
    .await;
    assert!(
        matches!(result,Err(SessionError::NotPickable{reason,..}) if reason.contains("No prompt sent"))
    );
}

#[tokio::test]
async fn a_level_the_model_does_not_offer_shows_what_it_runs_on_until_another_is_picked() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, _) = ThreadSession::start_with(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "which effort",
        ThreadChoice {
            thought_level: Some("max".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let meta = session.view().unwrap().meta;
    assert_eq!(meta.thought_level.as_deref(), Some("max"));
    let fallback = meta.level_fallback.unwrap();
    assert_eq!(fallback.runs_on.as_deref(), Some("Medium"));

    session.choice_slot().set(ThreadChoice {
        thought_level: Some("high".into()),
        ..Default::default()
    });
    assert_eq!(session.view().unwrap().meta.level_fallback, None);
    session.send("which effort").await.unwrap();
    let meta = deps.store().meta(&session.id()).unwrap();
    assert_eq!(meta.thought_level.as_deref(), Some("high"));
    assert_eq!(meta.level_fallback, None);
}
