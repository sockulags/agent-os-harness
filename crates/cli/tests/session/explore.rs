use super::*;
use harness_contracts::ThreadMode;

fn verified(provider: &ProviderDefinition, work: &str, explore: &str) -> ProviderReport {
    let mut checked = report("fake", Some(work), CheckStatus::Pass);
    checked.launch_id = Some(harness_core::versions::launch_id(provider));
    checked.modes = vec![work.into(), explore.into()];
    checked.read_only_mode = Some(explore.into());
    for id in [CheckId::ReadOnly, CheckId::GateRefusedWrite] {
        checked.checks.push(CheckResult {
            id,
            title: id.title().into(),
            status: CheckStatus::Pass,
            detail: String::new(),
            ms: None,
        });
    }
    checked
}

async fn explore_fixture() -> (World, SessionDeps, ThreadSession) {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_CODEX".into(), "1".into());
    let checked = verified(&deps.providers[0], "agent", "read-only");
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

    assert_eq!(
        work::prompts(&world).concat().matches(work::ENTRY).count(),
        1
    );
    session.choice_slot().set(pick(Some(ThreadMode::Work)));
    session.send(&write).await.unwrap();
    assert_eq!(session.view().unwrap().meta.mode, ThreadMode::Work);
    assert_eq!(
        work::prompts(&world).concat().matches(work::ENTRY).count(),
        2
    );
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

#[test]
fn explore_uses_only_the_mode_verified_for_this_launch() {
    let world = World::new();
    let provider = fake(world.root.path());
    let choice = |report| {
        main_agent_choices(Some(&matrix(vec![report])), std::slice::from_ref(&provider)).remove(0)
    };
    let checked = verified(&provider, "default", "plan");
    let valid = choice(checked.clone());
    assert_eq!(valid.mode.as_deref(), Some("default"));
    assert_eq!(valid.read_only_mode.as_deref(), Some("plan"));
    let mut old = checked.clone();
    old.read_only_mode = None;
    old.checks[1].detail = "agent mode plan".into();
    assert_eq!(choice(old).read_only_mode, None);
    let mut stale = checked.clone();
    stale.launch_id = Some("old".into());
    assert_eq!(choice(stale).read_only_mode, None);
    let mut missing = checked.clone();
    missing.modes.clear();
    assert_eq!(choice(missing).read_only_mode, None);
    for id in [CheckId::ReadOnly, CheckId::GateRefusedWrite] {
        let mut failed = checked.clone();
        failed
            .checks
            .iter_mut()
            .find(|c| c.id == id)
            .unwrap()
            .status = CheckStatus::Fail;
        assert_eq!(choice(failed).read_only_mode, None);
    }
    assert_eq!(
        choice(verified(&provider, "default", "read-write")).read_only_mode,
        None
    );
}

#[tokio::test]
async fn explore_fails_before_prompt_if_the_live_adapter_stops_offering_its_checked_mode() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.probe = Some(matrix(vec![verified(
        &deps.providers[0],
        "default",
        "plan",
    )]));
    let result = ThreadSession::start_with(
        deps,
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
        matches!(result, Err(SessionError::Gate(message)) if message.contains("No prompt sent"))
    );
}

#[tokio::test]
async fn isolated_explore_checkout_is_verified_before_read_only_agent_start() {
    let (world, deps, previous) = explore_fixture().await;
    previous.close().await;
    let path = harness_core::worktree::thread_directory(
        &world.project,
        &[&world.project],
        &deps.home,
        true,
    )
    .unwrap();
    let mut session = ThreadSession::after_checkout(
        deps,
        "fake",
        Some(&world.project),
        Some(path.clone()),
        "Explore",
        ThreadChoice {
            mode: Some(ThreadMode::Explore),
            ..Default::default()
        },
    )
    .unwrap();
    std::fs::rename(path.join(".git"), path.join("saved-link")).unwrap();
    assert!(matches!(
        session.send("say Read").await,
        Err(SessionError::Checkout(_))
    ));
    assert!(!session.agent_running());
    std::fs::rename(path.join("saved-link"), path.join(".git")).unwrap();
    std::fs::write(path.join("README.md"), "changed after adoption").unwrap();
    let actual = harness_core::run_gate::tree_stamp(&path);
    session.send("say Read").await.unwrap();
    assert_eq!(session.hub().state().opened_stamp, actual);
    session.close().await;
}
