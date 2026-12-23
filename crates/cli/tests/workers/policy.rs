use super::*;

#[tokio::test]
async fn spec_63_workers_elsewhere_keep_that_providers_default_level_and_kept_models() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.pickers.insert(
                "other".into(),
                ProviderPicker {
                    models: vec!["strong".into()],
                    reasoning: Some("high".into()),
                },
            );
            settings.roles.reader = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    let script = [
        call(
            "delegate",
            json!({"role": "reader", "brief": "which effort"}),
        ),
        call(
            "delegate",
            json!({"role": "reader", "brief": "which effort", "model": "standard"}),
        ),
        call("wait_workers", json!({"ids": ["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    let entries = world.entries(&session);
    // The starting level is for threads. A worker on another provider keeps its default.
    assert_eq!(agent_text(&entries, Some("w1")), ["effort: medium"]);
    // A model the user does not keep for the provider is refused with the ones they keep.
    let main = agent_text(&entries, None).join("\n");
    assert!(
        main.contains("standard is not a model the user keeps for other; use one of strong"),
        "{main}"
    );
}

#[tokio::test]
async fn spec_63_the_main_agent_runs_on_its_providers_reasoning() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.pickers.insert(
                "fake".into(),
                ProviderPicker {
                    models: Vec::new(),
                    reasoning: Some("low".into()),
                },
            );
        })
        .await;
    let (session, _) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), "which effort")
            .await
            .unwrap();

    assert_eq!(agent_text(&world.entries(&session), None), ["effort: low"]);
}

#[tokio::test]
async fn project_policy_applies_to_start_switch_delegation_and_reload() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let project = world.project.join(".harness");
    std::fs::create_dir_all(&project).unwrap();
    let file = project.join("settings.json");
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["fake"]}}"#).unwrap();
    let create = |provider: &str| {
        ThreadSession::create(
            deps.clone(),
            provider,
            Some(world.project.clone()),
            "task",
            Default::default(),
        )
    };
    assert!(matches!(create("other"), Err(e) if e.to_string().contains("excludes other")));
    let mut session = create("fake").unwrap();
    let id = session.id();
    let switch = ThreadSession::switch_main_agent(deps.clone(), &id, "other", None);
    assert!(matches!(switch, Err(e) if e.to_string().contains("excludes other")));
    assert_eq!(deps.store().meta(&id).unwrap().provider, "fake");
    let workers = session.workers();
    assert!(
        workers
            .override_provider("reader", Some("other".into()))
            .is_err()
    );
    let refused = workers
        .call(
            "delegate",
            &json!({"role":"reader", "provider":"other", "brief":"read"}),
        )
        .await
        .unwrap();
    assert!(refused.is_error && refused.text.contains("excludes other"));
    std::fs::write(&file, r#"{"roles":{"allowedProviders":[]}}"#).unwrap();
    assert!(
        workers
            .delegate("reader", "read")
            .unwrap_err()
            .contains("excludes fake")
    );
    assert!(
        matches!(session.send("say hello").await, Err(e) if e.to_string().contains("excludes fake"))
    );
    session.close().await;
    assert!(
        matches!(ThreadSession::open(deps, &id), Err(e) if e.to_string().contains("excludes fake"))
    );
}

#[tokio::test]
async fn revoking_the_main_provider_reports_the_error_and_releases_the_next_turn() {
    use std::sync::atomic::Ordering;

    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (mut session, _) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), "say first")
            .await
            .unwrap();
    let running = session.running_flag();
    let settings = world.project.join(".harness");
    std::fs::create_dir_all(&settings).unwrap();
    let file = settings.join("settings.json");
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["other"]}}"#).unwrap();
    running.store(true, Ordering::SeqCst);
    assert!(session.send("say forbidden").await.is_err());
    assert!(!running.load(Ordering::SeqCst));
    let entries = world.entries(&session);
    assert!(matches!(
        entries.last().map(|entry| &entry.event),
        Some(ThreadEvent::Error { message }) if message.contains("excludes fake")
    ));
    assert_eq!(agent_text(&entries, None), ["first"]);
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["fake"]}}"#).unwrap();
    session.send("say resumed").await.unwrap();
    assert_eq!(
        agent_text(&world.entries(&session), None),
        ["first", "resumed"]
    );
    assert!(!running.load(Ordering::SeqCst));
    session.close().await;
}

#[tokio::test]
async fn live_update_allows_a_new_provider_override_and_launch_in_the_open_session() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
        })
        .await;
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let allow = |providers: &[&str]| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"roles":{"allowedProviders":providers}}).to_string(),
        )
        .unwrap()
    };
    allow(&["fake"]);
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let choose = || workers.override_provider("reader", Some("other".into()));
    assert!(choose().unwrap_err().contains("excludes other"));
    allow(&["fake", "other"]);
    choose().unwrap();
    assert_eq!(workers.route(Role::Reader).unwrap().0.provider, "other");
    let reader = workers.delegate("reader", "say selected").unwrap();
    let rows = workers.wait(&[reader.id]).await;
    let result = rows[0].as_ref().unwrap();
    assert_eq!(result.state, WorkerState::Done);
    assert_eq!(result.provider, "other");
    allow(&["fake"]);
    assert!(choose().unwrap_err().contains("excludes other"));
    assert!(workers.delegate("reader", "say forbidden").is_err());
    workers.override_provider("reader", None).unwrap();
    assert_eq!(workers.route(Role::Reader).unwrap().0.provider, "fake");
    session.close().await;
}

#[tokio::test]
async fn restricted_worker_does_not_prompt_an_excluded_default_when_the_kept_model_disappears() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.pickers.insert(
                "other".into(),
                ProviderPicker {
                    models: vec!["strong".into()],
                    reasoning: None,
                },
            );
        })
        .await;
    let marker = world.root.path().join("retired");
    std::fs::write(&marker, "retired").unwrap();
    deps.providers
        .iter_mut()
        .find(|p| p.id == "other")
        .unwrap()
        .env
        .insert(
            "FAKE_ACP_RETIRE_STRONG".into(),
            marker.display().to_string(),
        );
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let original = workers.delegate("reader", "which model").unwrap();
    workers.wait(std::slice::from_ref(&original.id)).await;
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let retry = workers.restart(&original.id, None).unwrap();
    let rows = workers.wait(std::slice::from_ref(&retry.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed);
    assert!(
        refused
            .report
            .as_deref()
            .unwrap()
            .contains("No prompt sent")
    );
    assert!(
        !world
            .entries(&session)
            .iter()
            .any(|entry| matches!(&entry.event,
        ThreadEvent::WorkerStarted{worker,..} if worker==&retry.id))
    );
    session.close().await;
}

#[tokio::test]
async fn explicit_worker_picks_do_not_fall_back_or_change_role_defaults() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
            settings.roles.reader = Some(RoleSetting {
                provider: Some("missing".into()),
                model: None,
            });
        })
        .await;
    let session = ThreadSession::create(
        deps,
        "fake",
        Some(world.project.clone()),
        "task",
        Default::default(),
    )
    .unwrap();
    let workers = session.workers();
    let (automatic, reason) = workers.route(Role::Reader).unwrap();
    assert_eq!(automatic.provider, "fake");
    assert!(reason.contains("missing"));
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let (manual, reason) = workers.route(Role::Reader).unwrap();
    assert_eq!(manual.provider, "other");
    assert!(reason.contains("Thread override"));
    let conflict = workers
        .call(
            "delegate",
            &json!({"role":"reader","provider":"fake","brief":"read"}),
        )
        .await
        .unwrap();
    assert!(conflict.is_error && conflict.text.contains("assigns reader to other"));
    workers.override_provider("reader", None).unwrap();
    assert_eq!(workers.route(Role::Reader).unwrap().0.provider, "fake");
    session.close().await;
}
