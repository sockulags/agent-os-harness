use super::*;

async fn setup(world: &World, vars: &[(&str, &str)]) -> SessionDeps {
    let mut deps = world.harness().await;
    deps.legacy_workflow = false;
    let bin = world
        .root
        .path()
        .join(format!("agy{}", std::env::consts::EXE_SUFFIX));
    // A concurrent fork can inherit the writable copy until exec, making the
    // freshly copied program fail with ETXTBSY. Only the launch name needs to differ.
    #[cfg(unix)]
    std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_harness-fake-agent"), &bin).unwrap();
    #[cfg(not(unix))]
    std::fs::copy(env!("CARGO_BIN_EXE_harness-fake-agent"), &bin).unwrap();
    let def = &mut deps.providers[0];
    def.id = "gemini".into();
    def.command = bin.display().to_string();
    def.args = vec!["acp".into()];
    def.env.insert("FAKE_ACP_AGY".into(), "1.5.32".into());
    def.env.insert("FAKE_ACP_NO_STEER".into(), "1".into());
    for (name, value) in vars {
        def.env.insert(name.to_string(), value.to_string());
    }
    deps.probe = None;
    deps
}

async fn check(deps: &mut SessionDeps) -> ProviderReport {
    let result = harness_core::probe::probe_provider(
        &deps.providers[0],
        &deps.settings.probe,
        &deps.mcp,
        &|_| {},
    )
    .await;
    deps.probe = Some(matrix(vec![result.clone()]));
    result
}

fn available(deps: &SessionDeps) -> bool {
    main_agent_choices(deps.probe.as_ref(), &deps.providers)[0].available
}

#[tokio::test]
async fn verifies_both_modes_and_loads_the_selected_skill_in_the_project() {
    let world = World::new();
    let mut deps = setup(&world, &[]).await;
    let report = check(&mut deps).await;
    assert_eq!(report.checks.len(), 10);
    for c in &report.checks {
        assert_eq!(c.status, CheckStatus::Pass, "{c:?} {report:?}");
    }
    assert!(available(&deps));
    assert_eq!(report.gate_mode.as_deref(), Some("default"));
    assert_eq!(report.read_only_mode.as_deref(), Some("plan"));
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "gemini",
        Some(world.project.clone()),
        "/present inspect my project",
    )
    .await
    .unwrap();
    let id = session.id();
    let invocation = "Use the skill `present` via harness.read_skill with id `global:present`.\n\ninspect my project\n".to_owned();
    assert!(work::prompts(&world).contains(&invocation));
    assert!(
        events(&deps, &id)
            .iter()
            .any(|e| matches!(e, ThreadEvent::AgentMessage {text} if text.contains("--chart-1")))
    );
    session.close().await;
    let mut resumed = ThreadSession::open(deps.clone(), &id).unwrap();
    resumed.send("say next").await.unwrap();
    assert!(
        work::prompts(&world)
            .iter()
            .any(|p| p == &format!("{invocation}say next\n"))
    );
    resumed.close().await;
    deps.probe.as_mut().unwrap().providers[0].launch_id = None;
    assert!(!available(&deps));
}

#[tokio::test]
async fn silence_from_the_terminal_cannot_certify_read_only() {
    let world = World::new();
    let mut deps = setup(&world, &[("FAKE_AGY_SKIP", "plan")]).await;
    let report = check(&mut deps).await;
    assert_eq!(report.read_only_mode, None);
    assert!(available(&deps), "{report:?}");
    assert!(report.checks.iter().any(|c| c.id == CheckId::ReadOnly
        && c.status == CheckStatus::Fail
        && c.detail.contains("terminal unconfirmed")));
}

#[tokio::test]
async fn bypassing_ask_in_the_terminal_disables_chat() {
    let world = World::new();
    let mut deps = setup(&world, &[("FAKE_AGY_WRITE", "default")]).await;
    let report = check(&mut deps).await;
    assert_eq!(report.gate_mode, None);
    assert!(!available(&deps));
    assert!(
        report
            .checks
            .iter()
            .any(|c| c.id == CheckId::GateRefusedWrite
                && c.status == CheckStatus::Fail
                && c.detail.contains("terminal unconfirmed"))
    );
}

#[tokio::test]
async fn old_or_incompatible_servers_stop_before_any_model_prompt() {
    for (key, value, hint) in [
        ("FAKE_ACP_AGY", "1.5.9", "1.5.26"),
        ("FAKE_AGY_NO_HTTP", "1", "HTTP MCP"),
        ("unsafe", "1", "--dangerously-skip-permissions"),
    ] {
        let world = World::new();
        let mut deps = setup(&world, &[(key, value)]).await;
        if key == "unsafe" {
            deps.providers[0].args.push(hint.into());
        }
        let report = check(&mut deps).await;
        assert!(report.status_detail.contains(hint), "{report:?}");
        assert!(!available(&deps));
        assert!(work::prompts(&world).is_empty());
    }
}

#[tokio::test]
async fn only_an_explicit_action_starts_login_and_acp_checks_access_independently() {
    use harness_core::antigravity::account;
    let world = World::new();
    let mut deps = setup(&world, &[("FAKE_ACP_SIGNED_OUT", "1")]).await;
    let report = check(&mut deps).await;
    assert_eq!(report.status, ProviderStatus::NotSignedIn);
    assert!(report.status_detail.contains("agy login --status"));
    assert!(
        account(&deps.providers[0], false)
            .await
            .unwrap()
            .contains("could not be confirmed")
    );
    assert!(work::prompts(&world).is_empty());
    assert!(
        account(&deps.providers[0], true)
            .await
            .unwrap()
            .contains("is signed in")
    );
    let report = check(&mut deps).await;
    assert!(report.status_detail.contains("signed in but ACP requires"));
    assert!(!available(&deps));
}

#[tokio::test]
async fn duplicate_or_ambiguous_steering_test_keeps_the_queue() {
    for flag in ["FAKE_AGY_AMBIGUOUS", "FAKE_AGY_DOUBLE"] {
        let world = World::new();
        let mut deps = setup(&world, &[(flag, "1")]).await;
        let result = check(&mut deps).await;
        assert!(
            result
                .checks
                .iter()
                .any(|c| c.id == CheckId::Steering && c.status == CheckStatus::Fail)
        );
        assert!(available(&deps));
        steer(&world, deps, false).await;
    }
}

#[tokio::test]
async fn a_second_native_prompt_steers_a_running_turn_once() {
    let world = World::new();
    let mut deps = setup(&world, &[]).await;
    check(&mut deps).await;
    steer(&world, deps, true).await;
}

async fn steer(world: &World, mut deps: SessionDeps, enabled: bool) {
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "gemini",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    while heard.try_recv().is_ok() {}
    let steerer = session.steerer();
    let cancel = session.canceller();
    let watch = async {
        heard.recv().await.unwrap();
        let receipt = steerer.steer("only once".into(), vec![]).await.unwrap();
        if !receipt {
            cancel.cancel();
        }
        receipt
    };
    let (result, receipt) = tokio::time::timeout(Duration::from_secs(10), async {
        tokio::join!(session.send("wait"), watch)
    })
    .await
    .unwrap();
    result.unwrap();
    assert_eq!(receipt, enabled);
    let count = usize::from(enabled);
    assert_eq!(
        events(&deps, &session.id())
            .iter()
            .filter(|e| matches!(e, ThreadEvent::Steered { .. }))
            .count(),
        count
    );
    assert_eq!(
        work::prompts(world).concat().matches("only once").count(),
        count
    );
    if enabled {
        while heard.try_recv().is_ok() {}
        let uncertain = async {
            heard.recv().await.unwrap();
            steerer.steer("lost receipt".into(), vec![]).await
        };
        let (turn, result) = tokio::time::timeout(Duration::from_secs(10), async {
            tokio::join!(session.send("wait"), uncertain)
        })
        .await
        .unwrap();
        turn.unwrap();
        assert!(result.unwrap_err().contains("unconfirmed"));
        session.send("say next").await.unwrap();
        assert_eq!(
            work::prompts(world)
                .concat()
                .matches("lost receipt")
                .count(),
            1
        );
        assert!(
            !events(&deps, &session.id())
                .iter()
                .any(|e| matches!(e, ThreadEvent::Steered { text, .. } if text == "lost receipt"))
        );
    }
    session.close().await;
}

#[tokio::test]
async fn project_instructions_use_the_current_process_directory_and_mode() {
    let world = World::new();
    let mut deps = setup(&world, &[]).await;
    check(&mut deps).await;
    let other = world.root.path().join("another project");
    std::fs::create_dir(&other).unwrap();
    for (project, name) in [(&world.project, "first"), (&other, "second")] {
        std::fs::write(project.join("GEMINI.md"), name).unwrap();
        let (mut session, _) =
            ThreadSession::start(deps.clone(), "gemini", Some(project.clone()), "say ready")
                .await
                .unwrap();
        session.send("check project mode").await.unwrap();
        let rows = events(&deps, &session.id());
        {
            let mode = "default";
            assert!(rows.iter().any(|e| matches!(e, ThreadEvent::AgentMessage {text} if text.contains(&format!("verified {mode} {name}")))));
        }
        session.close().await;
    }
}

#[tokio::test]
async fn a_stale_probe_cannot_send_a_resumed_prompt_or_a_mode_change() {
    let world = World::new();
    let mut deps = setup(&world, &[]).await;
    check(&mut deps).await;
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "gemini",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let id = session.id();
    let error = session.send("leave read-only").await.unwrap_err();
    assert!(
        error.to_string().contains("verified permission mode"),
        "{error}"
    );
    session.close().await;
    deps.probe.as_mut().unwrap().providers[0].launch_id = Some("old".into());
    let mut reopened = ThreadSession::open(deps, &id).unwrap();
    assert!(reopened.send("say disallowed").await.is_err());
    assert!(!work::prompts(&world).concat().contains("say disallowed"));
    reopened.close().await;
}

#[tokio::test]
async fn older_cli_status_actions_never_launch_an_interactive_session() {
    let world = World::new();
    let deps = setup(&world, &[("FAKE_ACP_AGY", "1.5.27")]).await;
    for sign_in in [true, false] {
        let reason = harness_core::antigravity::account(&deps.providers[0], sign_in)
            .await
            .unwrap_err();
        assert!(reason.contains("1.5.28"), "{reason}");
    }
    assert!(work::prompts(&world).is_empty());
}
