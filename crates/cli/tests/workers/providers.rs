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
            .contains("the probe has not checked")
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
