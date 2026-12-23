use super::*;

pub(super) fn fake(id: &str, state: &Path) -> ProviderDefinition {
    ProviderDefinition {
        id: id.into(),
        command: env!("CARGO_BIN_EXE_harness-fake-agent").into(),
        args: Vec::new(),
        env: [("FAKE_ACP_STATE".to_owned(), state.display().to_string())]
            .into_iter()
            .collect(),
        login_hint: None,
    }
}

pub(super) fn ready(provider: &str) -> ProviderReport {
    ProviderReport {
        provider: provider.into(),
        launch_id: None,
        command: String::new(),
        status: ProviderStatus::Ready,
        status_detail: String::new(),
        agent: None,
        protocol_version: Some(1),
        load_session: true,
        modes: vec!["default".into()],
        gate_mode: Some("default".into()),
        read_only_mode: None,
        models: ["standard", "strong"]
            .into_iter()
            .map(|model| ModelOption {
                id: model.into(),
                name: model.into(),
            })
            .collect(),
        default_model: Some("standard".into()),
        // As the fake agent offers them, so reasoning has levels to pick from.
        thought_levels: ["low", "medium", "high"]
            .into_iter()
            .map(|level| ModelOption {
                id: level.into(),
                name: level.into(),
            })
            .collect(),
        default_thought_level: Some("medium".into()),
        checks: vec![CheckResult {
            id: CheckId::McpTool,
            title: CheckId::McpTool.title().into(),
            status: CheckStatus::Pass,
            detail: String::new(),
            ms: None,
        }],
        peak_memory_bytes: None,
        cpu_time_ms: None,
    }
}

#[tokio::test]
async fn resumed_workers_use_the_newly_verified_command_and_refuse_stale_reports() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let id = session.id();
    session.close().await;
    let mut stale = deps.clone();
    stale.providers[0].command = "missing-adapter".into();
    stale.probe = None;
    let session = ThreadSession::open(stale.clone(), &id).unwrap();
    let workers = session.workers();
    let delegate = || workers.delegate("reader", "say verified");
    assert!(
        delegate()
            .unwrap_err()
            .contains("Harness has not tested it")
    );
    let report = &mut deps.probe.as_mut().unwrap().providers[0];
    report.launch_id = Some(harness_core::versions::launch_id(&stale.providers[0]));
    workers.refresh_providers(&deps);
    assert!(delegate().is_err());
    deps.probe.as_mut().unwrap().providers[0].launch_id =
        Some(harness_core::versions::launch_id(&deps.providers[0]));
    workers.refresh_providers(&deps);
    let reader = delegate().unwrap();
    let results = workers.wait(&[reader.id]).await;
    assert_eq!(results[0].as_ref().unwrap().state, WorkerState::Done);
    workers.refresh_providers(&stale);
    assert!(delegate().is_err());
    session.close().await;
}

#[tokio::test]
async fn gemini_builder_runs_in_its_own_worktree_in_default_mode() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let bin = world
        .root
        .path()
        .join(format!("agy{}", std::env::consts::EXE_SUFFIX));
    // A link, as in session/gemini.rs: a fresh copy can fail to start with ETXTBSY.
    #[cfg(unix)]
    std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_harness-fake-agent"), &bin).unwrap();
    #[cfg(not(unix))]
    std::fs::copy(env!("CARGO_BIN_EXE_harness-fake-agent"), &bin).unwrap();
    let mut def = fake("gemini", &world.agent_state);
    def.command = bin.display().to_string();
    def.args = vec!["acp".into()];
    def.env.insert("FAKE_ACP_AGY".into(), "1.5.32".into());
    let report =
        harness_core::probe::probe_provider(&def, &deps.settings.probe, &deps.mcp, &|_| {}).await;
    deps.probe.as_mut().unwrap().providers.push(report);
    deps.providers.push(def);
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    workers
        .override_provider("builder", Some("gemini".into()))
        .unwrap();
    let builder = workers.delegate("builder", "check project mode").unwrap();
    let rows = workers.wait(std::slice::from_ref(&builder.id)).await;
    assert_eq!(
        rows[0].as_ref().unwrap().state,
        WorkerState::Done,
        "{rows:?}"
    );
    assert!(
        agent_text(&world.entries(&session), Some(&builder.id))
            .iter()
            .any(|text| text.contains("verified default"))
    );
    session.close().await;
}

#[tokio::test]
async fn spec_63_workers_on_the_main_agents_provider_follow_the_threads_level() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let ask = |worker: &str| {
        [
            call(
                "delegate",
                json!({"role": "reader", "brief": "which effort"}),
            ),
            call("wait_workers", json!({"ids": [worker]})),
        ]
        .join("\n")
    };
    let level = |level: &str| harness_contracts::ThreadChoice {
        thought_level: Some(level.into()),
        ..Default::default()
    };
    let (mut session, _) = ThreadSession::start_with(
        deps,
        "fake",
        Some(world.project.clone()),
        &ask("w1"),
        level("high"),
    )
    .await
    .unwrap();
    session.choice_slot().set(level("low"));
    session.send(&ask("w2")).await.unwrap();

    let entries = world.entries(&session);
    assert_eq!(agent_text(&entries, Some("w1")), ["effort: high"]);
    assert_eq!(agent_text(&entries, Some("w2")), ["effort: low"]);
}
