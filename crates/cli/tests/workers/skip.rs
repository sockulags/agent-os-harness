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
    assert_eq!(workers.set_aside("Skippa exporten."), [a.clone()]);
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
