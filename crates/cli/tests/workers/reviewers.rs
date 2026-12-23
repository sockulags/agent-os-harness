use super::*;

#[tokio::test]
async fn waiting_builder_avoids_the_provider_of_an_existing_reviewer() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let reviewer = workers.delegate("reviewer", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&reviewer.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    let active = running[0].as_ref().unwrap();
    assert_eq!(active.state, WorkerState::Running);
    assert_eq!(active.provider, "other");
    let queued = workers.delegate("builder", "say built").unwrap();
    assert_eq!(queued.provider, "fake");
    assert_eq!(queued.state, WorkerState::Queued);
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"roles":{"builder":{"provider":"other"}}}"#,
    )
    .unwrap();
    workers.stop(&reviewer.id).unwrap();
    let rows = workers.wait(&[queued.id]).await;
    let builder = rows[0].as_ref().unwrap();
    assert_eq!(builder.state, WorkerState::Done);
    assert_eq!(builder.provider, "fake");
    let id = session.id();
    session.close().await;

    let reopened = ThreadSession::open(deps, &id).unwrap();
    let refusal = reopened
        .workers()
        .override_provider("builder", Some("other".into()))
        .unwrap_err();
    assert!(refusal.contains("may not run on other"), "{refusal}");
    reopened.close().await;
}

#[tokio::test]
async fn reopened_review_excludes_the_provider_that_started_a_reassigned_builder() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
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
    let queued = workers
        .delegate(
            "builder",
            "Create a file named built.txt containing exactly the text: built",
        )
        .unwrap();
    assert_eq!(queued.provider, "fake");
    assert_eq!(queued.state, WorkerState::Queued);
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"roles":{"builder":{"provider":"other"}}}"#,
    )
    .unwrap();
    workers.stop(&blocker.id).unwrap();
    let result = workers.wait(std::slice::from_ref(&queued.id)).await;
    let built = result[0].as_ref().unwrap();
    assert_eq!(built.state, WorkerState::Done);
    assert_eq!(built.provider, "other");
    assert_eq!(built.files, ["built.txt"]);
    assert_eq!(workers.route(Role::Reviewer).unwrap().0.provider, "fake");
    let id = session.id();
    session.close().await;

    let reopened = ThreadSession::open(deps, &id).unwrap();
    let view = reopened.view().unwrap();
    let row = view.workers.iter().find(|row| row.id == queued.id).unwrap();
    assert_eq!(row.provider, "other");
    assert!(row.routing_reason.is_none(), "{:?}", row.routing_reason);
    let workers = reopened.workers();
    assert_eq!(workers.route(Role::Reviewer).unwrap().0.provider, "fake");
    let refused = workers
        .override_provider("reviewer", Some("other".into()))
        .unwrap_err();
    assert!(refused.contains("may not run on other"), "{refused}");
    reopened.close().await;
}

#[tokio::test]
async fn blocked_review_from_an_older_thread_can_be_started_without_a_new_main_turn() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let project = world.project.to_string_lossy();
    let mut thread = deps.store().create("work", "fake", Some(&project)).unwrap();
    let id = thread.meta().id.clone();
    let folder = world.project.join(".agent-os/evidence/sync");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("evidence.json"),
        json!({"claims":[{}, {}, {}, {
            "claim":"Independent review has approved the shared contracts.",
            "verdict":"INCONCLUSIVE","missing":"No approval yet."
        }]})
        .to_string(),
    )
    .unwrap();
    let reason = "This run changed files and has no current evidence report. Claim 4 is not verified. Resolve the cause.";
    thread
        .save_run_state(&harness_contracts::RunState {
            phase: harness_contracts::RunPhase::Begun,
            run: Some("sync".into()),
            quality_issue: Some(reason.into()),
            ..Default::default()
        })
        .unwrap();
    thread
        .append(ThreadEvent::Gate {
            rule: "turn-end".into(),
            subject: "turn end".into(),
            decision: Decision::Refused,
            reason: reason.into(),
        })
        .unwrap();
    drop(thread);
    let view = harness_core::session::stored_view(&deps, &id).unwrap();
    assert!(view.run.blocked.unwrap().needs_review);
    assert!(
        !view
            .items
            .iter()
            .any(|item| matches!(item, harness_contracts::ThreadItem::Gate { .. }))
    );
    let mut session = ThreadSession::open(deps, &id).unwrap();
    session.start_review().unwrap();
    assert_eq!(
        session
            .workers()
            .wait(&["w1".into()])
            .await
            .remove(0)
            .unwrap()
            .role,
        Role::Reviewer
    );
    assert_ne!(
        session.view().unwrap().run.phase,
        harness_contracts::RunPhase::Ended
    );
    session.close().await;
}

#[tokio::test]
async fn reopened_review_uses_an_allowed_provider_that_did_not_build() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
        })
        .await;
    let project = world.project.to_string_lossy().into_owned();
    let mut thread = deps.store().create("work", "fake", Some(&project)).unwrap();
    thread
        .append(ThreadEvent::WorkerQueued {
            retry_of: None,
            worker: "w1".into(),
            role: Role::Builder,
            provider: "fake".into(),
            routing_reason: None,
            title: None,
            group: None,
        })
        .unwrap();
    let id = thread.meta().id.clone();
    drop(thread);
    let session = ThreadSession::open(deps, &id).unwrap();
    let (reviewer, reason) = session.workers().route(Role::Reviewer).unwrap();
    assert_eq!(reviewer.provider, "other");
    assert!(reason.contains("which built"));
    session.workers().new_run();
    assert_eq!(
        session.workers().route(Role::Reviewer).unwrap().0.provider,
        "fake"
    );
    session.close().await;
}

#[tokio::test]
async fn a_task_route_and_its_reason_survive_ledger_replay() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        call(
            "delegate",
            json!({"role":"reader","provider":"other","brief":"say done"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.workers[0].provider, "other");
    assert_eq!(
        view.workers[0].routing_reason.as_deref(),
        Some("Task request: other")
    );
    assert_eq!(
        session.workers().route(Role::Reader).unwrap().0.provider,
        "fake"
    );
    session.close().await;
}
