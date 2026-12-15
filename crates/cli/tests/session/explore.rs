use super::*;
use harness_contracts::ThreadMode;

async fn explore_fixture() -> (World, SessionDeps, ThreadSession) {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_CODEX".into(), "1".into());
    let mut checked = report("fake", Some("read-only"), CheckStatus::Pass);
    checked.launch_id = Some(harness_core::versions::launch_id(&deps.providers[0]));
    deps.probe = Some(matrix(vec![checked]));
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say Original idea",
    )
    .await
    .unwrap();
    (world, deps, session)
}

#[tokio::test]
async fn replacement_sessions_hold_the_lease_and_stale_work_cannot_resume() {
    let (_world, deps, session) = explore_fixture().await;
    let id = session.id();
    let pick = |mode| ThreadChoice {
        mode,
        trust: Trust::Full,
        ..Default::default()
    };
    let original = deps.store().meta(&id).unwrap().session_id;
    assert!(ThreadSession::compact(deps.clone(), &id).is_err());
    assert!(ThreadSession::switch_main_agent(deps.clone(), &id, "fake", None).is_err());
    assert_eq!(deps.store().meta(&id).unwrap().session_id, original);
    session.close().await;

    let mut stale = ThreadSession::open(deps.clone(), &id).unwrap();
    let compacted = ThreadSession::compact(deps.clone(), &id).unwrap();
    stale.choice_slot().set(pick(Some(ThreadMode::Explore)));
    assert!(stale.apply_choice().await.is_err());
    assert_eq!(deps.store().meta(&id).unwrap().mode, ThreadMode::Work);
    compacted.close().await;

    let switched = ThreadSession::switch_main_agent(deps.clone(), &id, "fake", None).unwrap();
    assert!(session::change_stored_choice(&deps, &id, pick(Some(ThreadMode::Explore))).is_err());
    switched.close().await;
    session::change_stored_choice(&deps, &id, pick(Some(ThreadMode::Explore))).unwrap();
    assert!(stale.send("say stale").await.is_err());
    stale.choice_slot().set(pick(Some(ThreadMode::Work)));
    assert!(stale.apply_choice().await.is_err());
    assert_eq!(deps.store().meta(&id).unwrap().mode, ThreadMode::Explore);
    stale.close().await;
}

#[tokio::test]
async fn explore_survives_reopen_and_refuses_writes_and_workers_until_work_is_selected() {
    let (world, deps, mut session) = explore_fixture().await;
    let id = session.id();
    let file = world.project.join("README.md");
    let write = format!("write {}", file.display());
    let pick = |mode| ThreadChoice {
        mode,
        trust: Trust::Full,
        ..Default::default()
    };
    session.choice_slot().set(pick(Some(ThreadMode::Explore)));
    session
        .send(&format!("Call the tool delegate of the MCP server named harness with arguments {{\"role\":\"builder\",\"brief\":\"Change README\"}}\nrun echo attempt\n{write}"))
        .await
        .unwrap();
    assert!(
        session
            .workers()
            .answer_aside(
                "Would it be better to use a sidebar?",
                &session.hub().state()
            )
            .unwrap()
            .is_none()
    );
    assert!(session.workers().all().is_empty());
    assert!(!events(&deps, &id).iter().any(
        |e| matches!(e, ThreadEvent::AgentMessage {text} if text.contains("ran: echo attempt"))
    ));
    assert!(
        session
            .workers()
            .delegate("builder", "Change README")
            .unwrap_err()
            .contains("Explore")
    );
    session.close().await;

    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    session.choice_slot().set(pick(None));
    session
        .send(&format!("Looks good!\n{write}"))
        .await
        .unwrap();
    assert_eq!(session.view().unwrap().meta.mode, ThreadMode::Explore);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "e-forms\n");
    let history = events(&deps, &id);
    assert!(history.iter().any(
        |e| matches!(e, ThreadEvent::UserMessage { text, .. } if text.contains("Original idea"))
    ));
    let denied: usize = history
        .iter()
        .filter_map(|event| match event {
            ThreadEvent::AgentMessage { text } => Some(text.matches("permission refused").count()),
            _ => None,
        })
        .sum();
    assert_eq!(denied, 3);

    session.choice_slot().set(pick(Some(ThreadMode::Work)));
    session.send(&write).await.unwrap();
    assert_eq!(session.view().unwrap().meta.mode, ThreadMode::Work);
    assert_eq!(
        std::fs::read_to_string(file).unwrap(),
        "written by fake agent"
    );
    session.close().await;
}

#[tokio::test]
async fn explore_refuses_an_unproven_provider_before_the_first_prompt() {
    let world = World::new();
    let result = ThreadSession::start_with(
        world.harness().await,
        "fake",
        Some(world.project.clone()),
        "say Hello",
        ThreadChoice {
            mode: Some(ThreadMode::Explore),
            ..Default::default()
        },
    )
    .await;
    assert!(
        matches!(result, Err(SessionError::NotPickable { reason, .. }) if reason.contains("read-only"))
    );
}

#[tokio::test]
async fn explore_discards_a_provider_that_leaves_read_only_and_recovers() {
    let (world, deps, mut session) = explore_fixture().await;
    session.choice_slot().set(ThreadChoice {
        mode: Some(ThreadMode::Explore),
        trust: Trust::Full,
        ..Default::default()
    });
    let failure = session.send("leave read-only").await.err().unwrap();
    assert!(
        failure.to_string().contains("left read-only mode"),
        "{failure}"
    );
    assert!(!session.agent_running());
    let file = world.project.join("README.md");
    session
        .send(&format!("write {}", file.display()))
        .await
        .unwrap();
    assert_eq!(session.view().unwrap().meta.mode, ThreadMode::Explore);
    assert_eq!(std::fs::read_to_string(file).unwrap(), "e-forms\n");
    assert!(events(&deps, &session.id()).iter().any(
        |e| matches!(e, ThreadEvent::AgentMessage {text} if text.contains("permission refused"))
    ));
    session.close().await;
}
