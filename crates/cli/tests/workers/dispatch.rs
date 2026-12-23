use super::*;

#[tokio::test]
async fn initializing_reader_rechecks_provider_allowlist() {
    check_initializing_reader(
        json!({"roles":{"allowedProviders":["fake"]}}),
        "excludes other",
    )
    .await;
}

#[tokio::test]
async fn initializing_reader_rechecks_model_picker() {
    check_initializing_reader(json!({"pickers":{"other":{"models":["strong"]}}}), "model").await;
}

#[tokio::test]
async fn initializing_reader_rechecks_project_model_pin() {
    check_initializing_reader(
        json!({"roles":{"reader":{"provider":"other","model":"strong"}}}),
        "model",
    )
    .await;
}

async fn check_initializing_reader(policy: Value, reason: &str) {
    use tokio::io::AsyncWriteExt;
    let world = World::new();
    let gate = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    hold_other_init(&world, &mut deps, gate.local_addr().unwrap());
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let file = folder.join("settings.json");
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["fake","other"]}}"#).unwrap();
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let reader = workers.delegate("reader", "say forbidden").unwrap();
    let limit = Duration::from_secs(10);
    let (mut release, _) = tokio::time::timeout(limit, gate.accept())
        .await
        .unwrap()
        .unwrap();
    std::fs::write(file, policy.to_string()).unwrap();
    release.write_all(&[1]).await.unwrap();
    let rows = tokio::time::timeout(limit, workers.wait(&[reader.id]))
        .await
        .unwrap();
    assert!(
        !world.root.path().join("prompt").exists(),
        "reader received a prompt"
    );
    let row = rows[0].as_ref().unwrap();
    assert_eq!(row.state, WorkerState::Failed);
    assert!(row.report.as_deref().unwrap().contains(reason), "{row:?}");
    session.close().await;
}

async fn approved_builder_session(
    world: &World,
    hold_init: Option<std::net::SocketAddr>,
) -> ThreadSession {
    let mut deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            if hold_init.is_some() {
                settings.roles.builder = Some(RoleSetting {
                    provider: Some("other".into()),
                    model: None,
                });
            }
            settings.gate.plan_first = true;
            settings.gate.question_wait_seconds = 0;
            settings.threads.default_trust = harness_contracts::Trust::Ask;
        })
        .await;
    if let Some(address) = hold_init {
        hold_other_init(world, &mut deps, address);
    }
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call(
            "begin_stage",
            json!({"journey":"something-new","stage":"feature","run":"q","check":"build once"}),
        ),
        builder_plan("First"),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    approve_latest_plan(world, &session);
    session
}

#[tokio::test]
async fn initializing_builder_cannot_prompt_after_plan_replacement() {
    check_builder_plan_replacement(false).await;
}

#[tokio::test]
async fn initializing_builder_cannot_use_approval_of_a_replacement_plan() {
    check_builder_plan_replacement(true).await;
}

async fn check_builder_plan_replacement(approve: bool) {
    use tokio::io::AsyncWriteExt;
    let world = World::new();
    let gate = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut session = approved_builder_session(&world, Some(gate.local_addr().unwrap())).await;
    let workers = session.workers().clone();
    let builder = workers.delegate("builder", "say forbidden").unwrap();
    let limit = Duration::from_secs(10);
    let (mut release, _) = tokio::time::timeout(limit, gate.accept())
        .await
        .unwrap()
        .unwrap();
    session.send(&builder_plan("Replacement")).await.unwrap();
    assert!(session.hub().plan_refusal("builder").is_some());
    if approve {
        approve_latest_plan(&world, &session);
    }
    release.write_all(&[1]).await.unwrap();
    let rows = tokio::time::timeout(limit, workers.wait(std::slice::from_ref(&builder.id)))
        .await
        .unwrap();
    assert!(
        !world.root.path().join("prompt").exists(),
        "builder received a prompt"
    );
    let row = rows[0].as_ref().unwrap();
    assert_eq!(row.state, WorkerState::Failed);
    if approve {
        assert!(row.report.as_deref().unwrap().contains("replaced"));
        assert!(!session.view().unwrap().workers[0].can_restart);
        assert!(
            workers
                .restart(&builder.id, None)
                .unwrap_err()
                .contains("replaced")
        );
        let fresh = workers.delegate("builder", "say current").unwrap();
        let (mut release, _) = tokio::time::timeout(limit, gate.accept())
            .await
            .unwrap()
            .unwrap();
        release.write_all(&[1]).await.unwrap();
        let rows = tokio::time::timeout(limit, workers.wait(&[fresh.id]))
            .await
            .unwrap();
        assert_eq!(rows[0].as_ref().unwrap().report.as_deref(), Some("current"));
        assert!(world.root.path().join("prompt").exists());
    } else {
        assert!(row.report.as_deref().unwrap().contains("propose_plan"));
    }
    session.close().await;
}

#[tokio::test]
async fn dispatched_reader_uses_the_model_pinned_while_waiting_for_a_slot() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let marker = world.root.path().join("retired");
    deps.providers
        .iter_mut()
        .find(|p| p.id == "fake")
        .unwrap()
        .env
        .insert(
            "FAKE_ACP_RETIRE_STRONG".into(),
            marker.display().to_string(),
        );
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let configure = |model: &str| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"workers":{"maxParallel":1},"roles":{"reader":{"model":model}}}).to_string(),
        )
        .unwrap()
    };
    configure("standard");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers.delegate("reader", "which model").unwrap();
    assert_eq!(queued.model.as_deref(), Some("standard"));
    assert_eq!(queued.state, WorkerState::Queued);
    configure("strong");
    workers.stop(&blocker.id).unwrap();
    let result = workers.wait(&[queued.id]).await;
    let reader = result[0].as_ref().unwrap();
    assert_eq!(reader.ran_on.as_deref(), Some("strong"));
    assert_eq!(reader.report.as_deref(), Some("model: strong"));
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    assert_eq!(
        running[0].as_ref().unwrap().ran_on.as_deref(),
        Some("strong")
    );
    let waiting = workers.delegate("reader", "which model").unwrap();
    assert_eq!(waiting.state, WorkerState::Queued);
    std::fs::write(marker, "retired").unwrap();
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(std::slice::from_ref(&waiting.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed, "{:?}", refused.report);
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
        ThreadEvent::WorkerStarted{worker,..} if worker==&waiting.id))
    );
    session.close().await;
}

#[tokio::test]
async fn dispatched_reader_rechecks_a_retried_prerequisite_before_launch() {
    check_retried_prerequisite(false).await;
}

#[tokio::test]
async fn initializing_reader_rechecks_a_retried_prerequisite() {
    check_retried_prerequisite(true).await;
}

async fn check_retried_prerequisite(during_init: bool) {
    use tokio::io::AsyncWriteExt;
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let gate = if during_init {
        let gate = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        hold_other_init(&world, &mut deps, gate.local_addr().unwrap());
        Some(gate)
    } else {
        None
    };
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        json!({"workers":{"maxParallel": if during_init { 2 } else { 1 }}}).to_string(),
    )
    .unwrap();
    let script = [
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"First"},{"id":"b","text":"Next","dependsOn":["a"]}]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"say ready","group":"a"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let dependent = workers
        .delegate_task(
            "reader",
            "say forbidden",
            None,
            Some("b".into()),
            harness_core::workers::Pick {
                provider: during_init.then(|| "other".into()),
                model: None,
            },
        )
        .unwrap();
    let release = if let Some(gate) = gate {
        Some(
            tokio::time::timeout(Duration::from_secs(10), gate.accept())
                .await
                .unwrap()
                .unwrap()
                .0,
        )
    } else {
        assert_eq!(dependent.state, WorkerState::Queued);
        None
    };
    let retry = workers.restart("w1", None).unwrap();
    workers.stop(&retry.id).unwrap();
    assert_eq!(
        workers.wait(&[retry.id]).await[0].as_ref().unwrap().state,
        WorkerState::Stopped
    );
    if let Some(mut release) = release {
        release.write_all(&[1]).await.unwrap();
    }
    workers.stop(&blocker.id).unwrap();
    let result = workers.wait(std::slice::from_ref(&dependent.id)).await;
    let reader = result[0].as_ref().unwrap();
    assert!(
        !world.root.path().join("prompt").exists(),
        "dependent received a prompt"
    );
    assert_eq!(reader.state, WorkerState::Failed);
    assert!(reader.report.as_deref().unwrap().contains("b waits for a"));
    assert!(!world.entries(&session).iter().any(
        |e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&dependent.id)
    ));
    session.close().await;
}
