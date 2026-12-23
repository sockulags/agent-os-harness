use super::*;

#[tokio::test]
async fn invalid_retry_preserves_a_running_worker_and_its_graph_ownership() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = call(
        "write_task_list",
        json!({"items":[{"id":"a","text":"Read"}]}),
    );
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers
        .delegate_task("reader", "wait", None, Some("a".into()), Default::default())
        .unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&first.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    assert_eq!(
        running[0].as_ref().unwrap().ran_on.as_deref(),
        Some("standard")
    );
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"workers":{"maxParallel":0}}"#,
    )
    .unwrap();
    let error = workers.restart(&first.id, None).unwrap_err();
    assert!(error.contains("maxParallel"), "{error}");
    assert_eq!(workers.all().len(), 1);
    assert_eq!(workers.all()[0].state, WorkerState::Running);
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart && view.workers[0].restart_models.is_empty());
    assert_eq!(
        view.graph.unwrap()[0].owner.as_deref(),
        Some(first.id.as_str())
    );
    let keep = |models: &[&str]| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"pickers":{"fake":{"models":models}}}).to_string(),
        )
        .unwrap()
    };
    keep(&["gone"]);
    let attempt = workers.restart(&first.id, None);
    let unchanged = workers.all();
    assert!(
        attempt.is_err(),
        "retry: {attempt:?}, workers: {unchanged:?}"
    );
    assert_eq!(unchanged.len(), 1);
    assert_eq!(unchanged[0].state, WorkerState::Running);
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart);
    assert!(view.workers[0].restart_models.is_empty());
    assert_eq!(
        view.graph.unwrap()[0].owner.as_deref(),
        Some(first.id.as_str())
    );
    keep(&["strong"]);
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart);
    assert_eq!(
        view.workers[0]
            .restart_models
            .iter()
            .map(|m| m.id.as_str())
            .collect::<Vec<_>>(),
        ["strong"]
    );
    assert!(workers.restart(&first.id, Some("standard".into())).is_err());
    assert_eq!(workers.all().len(), 1);
    assert_eq!(workers.all()[0].state, WorkerState::Running);
    let replacement = workers.restart(&first.id, Some("strong".into())).unwrap();
    let rows = workers
        .wait_until(
            std::slice::from_ref(&replacement.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    assert_eq!(rows[0].as_ref().unwrap().ran_on.as_deref(), Some("strong"));
    workers.stop(&replacement.id).unwrap();
    workers.wait(&[replacement.id]).await;
    session.close().await;
}

#[tokio::test]
async fn graph_retry_requires_a_live_task_after_provider_switch() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"First"},{"id":"b","text":"Next","dependsOn":["a"]}]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"wait","group":"a"}),
        ),
        call("stop_worker", json!({"id":"w1"})),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let id = session.id();
    let live_view = session.view().unwrap();
    assert!(live_view.workers[0].can_restart);
    let live = live_view.graph.unwrap();
    assert!(live[0].retry);
    assert_eq!(live[1].waiting, ["a"]);
    session.close().await;
    let stored = harness_core::session::stored_view(&deps, &id)
        .unwrap()
        .graph
        .unwrap();
    assert!(!stored[0].retry);
    let reopened = ThreadSession::switch_main_agent(deps, &id, "other", None).unwrap();
    let reopened_view = reopened.view().unwrap();
    assert!(!reopened_view.workers[0].can_restart);
    let graph = reopened_view.graph.unwrap();
    assert_eq!(graph[0].status, "stopped");
    assert!(!graph[0].retry);
    assert_eq!(graph[1].waiting, ["a"]);
    reopened.close().await;
}

#[tokio::test]
async fn historical_worker_cannot_retry_a_replaced_graph_task() {
    let world = World::new();
    let deps = world
        .harness(|settings| settings.workers.max_parallel = 1)
        .await;
    let plan = |text: &str| {
        call(
            "write_task_list",
            json!({"items":[
                {"id":"a","text":text},{"id":"b","text":"Next","dependsOn":["a"]}
            ]}),
        )
    };
    let script = [
        plan("Original"),
        call(
            "delegate",
            json!({"role":"reader","brief":"say original","group":"a"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let original = session.view().unwrap();
    assert!(original.workers[0].can_restart);
    assert_eq!(original.graph.unwrap()[0].status, "completed");
    session.send(&plan("Replacement")).await.unwrap();
    let workers = session.workers().clone();
    let replacement = session.view().unwrap();
    let result = workers.restart("w1", None);
    assert!(result.is_err(), "historical retry started: {result:?}");
    assert!(!replacement.workers[0].can_restart);
    assert_eq!(workers.all().len(), 1);
    assert_eq!(session.view().unwrap().graph.unwrap()[1].waiting, ["a"]);
    let current = workers
        .delegate_task(
            "reader",
            "say replacement",
            None,
            Some("a".into()),
            Default::default(),
        )
        .unwrap();
    workers.wait(std::slice::from_ref(&current.id)).await;
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart);
    assert!(view.workers[1].can_restart);
    assert!(view.graph.unwrap()[1].waiting.is_empty());
    assert!(workers.restart("w1", None).is_err());
    let again = workers.restart(&current.id, None).unwrap();
    let rows = workers.wait(std::slice::from_ref(&again.id)).await;
    assert_eq!(
        rows[0].as_ref().unwrap().report.as_deref(),
        Some("replacement")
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
    let queued = workers.restart(&again.id, None).unwrap();
    assert_eq!(queued.state, WorkerState::Queued);
    session.send(&plan("Third task")).await.unwrap();
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(std::slice::from_ref(&queued.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed);
    assert!(
        refused
            .report
            .as_deref()
            .unwrap()
            .contains("no longer owns task a")
    );
    assert!(!world.entries(&session).iter().any(
        |entry| matches!(&entry.event,ThreadEvent::WorkerStarted{worker,..} if worker==&queued.id)
    ));
    assert_eq!(session.view().unwrap().graph.unwrap()[1].waiting, ["a"]);
    session.close().await;
}

#[tokio::test]
async fn retry_checks_the_latest_prerequisites_before_starting_a_worker() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let plan = |status: &str| {
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"First","status":status},{"id":"b","text":"Next","dependsOn":["a"]}]}),
        )
    };
    let script = [
        plan("completed"),
        call(
            "delegate",
            json!({"role":"reader","brief":"say done","group":"b"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
        plan("pending"),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    assert!(!session.view().unwrap().workers[0].can_restart);
    let error = workers.restart("w1", None).unwrap_err();
    assert!(error.contains("b waits for a"), "{error}");
    assert_eq!(workers.all().len(), 1);
    session.close().await;
}

#[tokio::test]
async fn spec_71_the_user_runs_a_workers_task_again_and_writes_to_workers() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        call(
            "delegate",
            json!({"role": "reader", "brief": "say read it", "title": "Read the form"}),
        ),
        call("wait_workers", json!({"ids": ["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers().clone();
    assert!(
        workers.message("w1", "also the footer").is_err(),
        "a finished worker takes no new words"
    );
    assert!(workers.message("w9", "hi").is_err());
    let again = workers.restart("w1", None).unwrap();
    assert_eq!(again.id, "w2");
    let first = workers.statuses(&["w1".into()]).remove(0).unwrap();
    assert!(
        first
            .report
            .unwrap_or_default()
            .contains("ran this task again as w2"),
        "the main agent learns which worker to follow"
    );
    let done = workers.wait(&["w2".into()]).await.remove(0).unwrap();
    assert_eq!(done.state, WorkerState::Done);
    let entries = world.entries(&session);
    assert!(entries.iter().any(|entry| matches!(
        &entry.event,
        ThreadEvent::WorkerQueued { worker, title, .. }
            if worker == "w2" && title.as_deref() == Some("Read the form")
    )));
    session.close().await;
}
