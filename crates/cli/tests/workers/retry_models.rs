use super::*;

#[tokio::test]
async fn graph_retry_uses_the_new_provider_without_the_old_model() {
    check_graph_retry_provider("strong", "standard").await;
    check_graph_retry_provider("standard", "strong").await;
}

async fn check_graph_retry_provider(original: &str, allowed: &str) {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            settings.roles.reader = Some(RoleSetting {
                provider: Some("fake".into()),
                model: Some(original.into()),
            });
            settings.pickers.insert(
                "other".into(),
                ProviderPicker {
                    models: vec![allowed.into()],
                    reasoning: None,
                },
            );
        })
        .await;
    deps.providers
        .iter_mut()
        .find(|provider| provider.id == "fake")
        .unwrap()
        .env
        .insert("FAKE_ACP_SIGNED_OUT".into(), "1".into());
    let script = [
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"Read"},{"id":"b","text":"Read later"}]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"which model","group":"a"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "other", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.all().remove(0);
    assert_eq!(first.state, WorkerState::Failed);
    assert_eq!(first.provider, "fake");
    assert_eq!(first.model.as_deref(), Some(original));
    let later = workers
        .delegate_task(
            "reader",
            "which model",
            None,
            Some("b".into()),
            Default::default(),
        )
        .unwrap();
    let failed = workers.wait(std::slice::from_ref(&later.id)).await;
    assert_eq!(failed[0].as_ref().unwrap().state, WorkerState::Failed);
    let blocker = workers.delegate("verifier", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers.restart(&later.id, None).unwrap();
    assert_eq!(queued.provider, "fake");
    assert_eq!(queued.state, WorkerState::Queued);
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let graph = session.view().unwrap().graph.unwrap();
    assert!(graph[0].retry);
    let retry = workers
        .restart(graph[0].owner.as_deref().unwrap(), None)
        .unwrap();
    assert_eq!(retry.provider, "other");
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(&[retry.id, queued.id]).await;
    for row in rows {
        let done = row.unwrap();
        assert_eq!(done.state, WorkerState::Done);
        assert_eq!(done.provider, "other");
        assert_eq!(done.ran_on.as_deref(), Some(allowed));
        assert_eq!(done.report.unwrap(), format!("model: {allowed}"));
    }
    assert!(
        session
            .view()
            .unwrap()
            .graph
            .unwrap()
            .iter()
            .all(|node| node.status == "completed")
    );
    session.close().await;
}

#[tokio::test]
async fn missing_picker_models_block_retries_until_an_offered_id_is_allowed() {
    let world = World::new();
    let deps = world
        .harness(|settings| settings.workers.max_parallel = 1)
        .await;
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "which model").unwrap();
    let rows = workers.wait(std::slice::from_ref(&first.id)).await;
    assert_eq!(
        rows[0].as_ref().unwrap().ran_on.as_deref(),
        Some("standard")
    );
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let keep = |models: &[&str]| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"pickers":{"fake":{"models":models}}}).to_string(),
        )
        .unwrap()
    };
    keep(&["gone"]);
    let error = workers.restart(&first.id, None).unwrap_err();
    assert!(error.contains("None of the configured models"), "{error}");
    assert_eq!(workers.all().len(), 1);
    assert!(
        workers
            .override_provider("reader", Some("fake".into()))
            .is_err()
    );
    keep(&["gone", "standard"]);
    workers
        .override_provider("reader", Some("fake".into()))
        .unwrap();
    assert!(workers.restart(&first.id, Some("strong".into())).is_err());
    let valid = workers.restart(&first.id, None).unwrap();
    let rows = workers.wait(&[valid.id]).await;
    assert_eq!(
        rows[0].as_ref().unwrap().report.as_deref(),
        Some("model: standard")
    );
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers.restart(&first.id, None).unwrap();
    assert_eq!(queued.state, WorkerState::Queued);
    keep(&["gone"]);
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(std::slice::from_ref(&queued.id)).await;
    assert_eq!(rows[0].as_ref().unwrap().state, WorkerState::Failed);
    assert!(
        !world.entries(&session).iter().any(
            |e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&queued.id)
        )
    );
    session.close().await;
}

#[tokio::test]
async fn retained_model_id_cannot_be_replaced_by_another_models_display_name() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: None,
                model: Some("strong".into()),
            });
        })
        .await;
    let fake = deps
        .probe
        .as_mut()
        .unwrap()
        .providers
        .iter_mut()
        .find(|p| p.provider == "fake")
        .unwrap();
    fake.models
        .iter_mut()
        .find(|m| m.id == "standard")
        .unwrap()
        .name = "strong".into();
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "which model").unwrap();
    let rows = workers.wait(std::slice::from_ref(&first.id)).await;
    assert_eq!(rows[0].as_ref().unwrap().ran_on.as_deref(), Some("strong"));
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"pickers":{"fake":{"models":["standard"]}}}"#,
    )
    .unwrap();
    let error = workers.restart(&first.id, None).unwrap_err();
    assert!(error.contains("strong"), "{error}");
    assert_eq!(workers.all().len(), 1);
    workers
        .override_provider("reader", Some("fake".into()))
        .unwrap();
    assert!(
        workers
            .restart(&first.id, None)
            .unwrap_err()
            .contains("strong")
    );
    session.close().await;
}

#[tokio::test]
async fn same_model_retry_refuses_a_model_removed_after_the_first_run() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: None,
                model: Some("strong".into()),
            });
        })
        .await;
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
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "which model").unwrap();
    let rows = workers.wait(std::slice::from_ref(&first.id)).await;
    assert_eq!(
        rows[0].as_ref().unwrap().report.as_deref(),
        Some("model: strong")
    );
    std::fs::write(&marker, "retired").unwrap();
    let retry = workers.restart(&first.id, None).unwrap();
    let rows = workers.wait(std::slice::from_ref(&retry.id)).await;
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
            .any(|e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&retry.id))
    );
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let switched = workers.restart(&first.id, None).unwrap();
    let rows = workers.wait(&[switched.id]).await;
    let done = rows[0].as_ref().unwrap();
    assert_eq!(done.provider, "other");
    assert_eq!(done.report.as_deref(), Some("model: standard"));
    session.close().await;
}

#[tokio::test]
async fn explicit_retry_model_is_checked_against_the_new_provider_before_prompting() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let other = deps
        .probe
        .as_mut()
        .unwrap()
        .providers
        .iter_mut()
        .find(|p| p.provider == "other")
        .unwrap();
    other.models.retain(|model| model.id != "strong");
    other.models.push(ModelOption {
        id: "retired".into(),
        name: "Retired".into(),
    });
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "wait").unwrap();
    workers.stop(&first.id).unwrap();
    workers.wait(std::slice::from_ref(&first.id)).await;
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.workers[0].provider, "fake");
    assert_eq!(view.workers[0].restart_provider.as_deref(), Some("other"));
    let unavailable = workers
        .restart(&first.id, Some("strong".into()))
        .unwrap_err();
    assert!(
        unavailable.contains("strong") && unavailable.contains("other"),
        "{unavailable}"
    );
    let stale = workers.restart(&first.id, Some("retired".into())).unwrap();
    let rows = workers.wait(std::slice::from_ref(&stale.id)).await;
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
            .any(|e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&stale.id))
    );
    let valid = workers.restart(&first.id, Some("standard".into())).unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&valid.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    let active = running[0].as_ref().unwrap();
    assert_eq!(active.provider, "other");
    assert_eq!(active.ran_on.as_deref(), Some("standard"));
    workers.stop(&valid.id).unwrap();
    workers.wait(&[valid.id]).await;
    workers.override_provider("reader", None).unwrap();
    assert!(
        session.view().unwrap().workers[0]
            .restart_provider
            .is_none()
    );
    session.close().await;
}
