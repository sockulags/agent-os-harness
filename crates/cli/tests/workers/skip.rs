use super::*;

#[tokio::test]
async fn active_builder_checkouts_warn_about_a_shared_contract_until_the_overlap_clears() {
    use harness_contracts::ConflictThread;
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    std::fs::write(world.project.join("inherited.proto"), "already here").unwrap();
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let ids = [
        workers.delegate("builder", "wait").unwrap().id,
        workers.delegate("builder", "wait").unwrap().id,
    ];
    let running = workers
        .wait_until(&ids, Duration::from_secs(10), |rows| {
            rows.iter().all(|r| r.as_ref().unwrap().ran_on.is_some())
        })
        .await;
    assert!(
        running
            .iter()
            .all(|r| r.as_ref().unwrap().state == WorkerState::Running)
    );
    let scan = || {
        harness_core::review::conflicts(workers.conflict_checkouts(
            session.hub().state(),
            ConflictThread {
                id: session.id(),
                title: "Build".into(),
            },
        ))
        .unwrap()
    };
    assert!(scan().is_empty());
    let root = deps.home.join("worktrees").join(session.id());
    for id in &ids {
        std::fs::write(root.join(id).join("shared.proto"), id).unwrap();
    }
    let warnings = scan();
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contract);
    assert_eq!(warnings[0].path, "shared.proto");
    assert_eq!(warnings[0].threads.len(), 2);
    assert_ne!(warnings[0].threads[0].title, warnings[0].threads[1].title);
    assert!(
        warnings[0]
            .threads
            .iter()
            .all(|thread| thread.id == session.id())
    );
    std::fs::remove_file(root.join(&ids[0]).join("shared.proto")).unwrap();
    assert!(scan().is_empty());
    workers.stop_all().await.unwrap();
    session.close().await;
}

#[tokio::test]
async fn skipping_a_named_builder_preserves_its_files_and_only_stops_that_task() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let start = |name: &str| {
        workers
            .delegate_task(
                "builder",
                "wait",
                Some(name.into()),
                None,
                Default::default(),
            )
            .unwrap()
            .id
    };
    let a = start("Exporten");
    let b = start("Importen");
    let ids = [a.clone(), b.clone()];
    let rows = workers
        .wait_until(&ids, Duration::from_secs(30), |rows| {
            rows.iter().all(|r| r.as_ref().unwrap().ran_on.is_some())
        })
        .await;
    assert!(
        rows.iter()
            .all(|r| r.as_ref().unwrap().state == WorkerState::Running)
    );
    let path = deps
        .home
        .join("worktrees")
        .join(session.id())
        .join(&a)
        .join("export.txt");
    std::fs::write(&path, "unfinished").unwrap();
    assert!(workers.set_aside("Skippa exporten?").is_empty());
    assert!(workers.set_aside("Kan vi skippa exporten").is_empty());
    assert!(workers.set_aside("Skippa inte exporten").is_empty());
    assert_eq!(
        workers.set_aside("Skippa exporten."),
        std::slice::from_ref(&a)
    );
    let rows = workers.wait(&[a]).await;
    assert_eq!(rows[0].as_ref().unwrap().state, WorkerState::Stopped);
    assert!(
        workers
            .all()
            .iter()
            .any(|w| w.id == b && w.state == WorkerState::Running)
    );
    workers.message(&b, "say done").unwrap();
    let other = workers.wait(&[b]).await;
    assert_eq!(other[0].as_ref().unwrap().state, WorkerState::Done);
    workers.run_ended();
    assert_eq!(std::fs::read_to_string(path).unwrap(), "unfinished");
    assert!(!world.project.join("export.txt").exists());
}

#[tokio::test]
async fn side_answer_stays_in_chat_while_builder_continues() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let builder = workers.delegate("builder", "wait").unwrap();
    let before = session.hub().state();
    let id = workers
        .answer_aside("Sidofråga: varför?", &before)
        .unwrap()
        .unwrap();
    let answer = workers.wait(std::slice::from_ref(&id)).await;
    let row = answer[0].as_ref().unwrap();
    assert_eq!(row.state, WorkerState::Done);
    assert!(workers.restart(&id, None).is_err());
    let saved = harness_core::session::stored_view(&deps, &session.id()).unwrap();
    assert!(saved.items.iter().any(|item| matches!(item,harness_contracts::ThreadItem::Aside{worker,answer:Some(_),..} if worker==&id)));
    assert_eq!(session.hub().state().plan_revision, before.plan_revision);
    assert!(
        workers
            .all()
            .iter()
            .any(|w| w.id == builder.id && !w.state.finished())
    );
    workers.stop_all().await.unwrap();
}

#[tokio::test]
async fn quota_refusal_for_an_aside_keeps_the_main_assignment_active() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    workers.set_quota_reserve(10);
    let id = workers
        .answer_aside("Side question: why?", &session.hub().state())
        .unwrap()
        .unwrap();
    let result = workers.wait(&[id]).await;
    assert_eq!(result[0].as_ref().unwrap().state, WorkerState::Failed);
    assert!(!session.hub().on_hold());
}
