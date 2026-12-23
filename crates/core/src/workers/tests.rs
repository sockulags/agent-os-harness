use super::*;

fn provider(id: &str) -> ProviderDefinition {
    ProviderDefinition {
        id: id.into(),
        command: "unused".into(),
        args: Vec::new(),
        env: Default::default(),
        login_hint: None,
    }
}

async fn workers(reviewer_other_provider: bool) -> (tempfile::TempDir, Workers) {
    let dir = tempfile::tempdir().unwrap();
    let mut settings = Settings::default();
    settings.roles.reviewer_other_provider = reviewer_other_provider;
    let workers = Workers::new(WorkerContext {
        global_settings: dir.path().join("settings.json"),
        providers: vec![provider("claude")],
        probe: None,
        settings,
        main_provider: "claude".into(),
        main_level: Arc::default(),
        project: dir.path().to_path_buf(),
        work_skill: dir.path().to_path_buf(),
        worktrees: dir.path().join("worktrees"),
        mcp: Arc::new(McpServer::start(&Default::default()).await.unwrap()),
        tokens: crate::tokens::TokenLedger::new(dir.path(), "t"),
        record: Arc::new(|_, _| {}),
        worker_plan: Arc::new(|_| Ok(None)),
        check_group: Arc::new(|_| Ok(None)),
        asker: None,
    });
    workers.table().insert(
        "w1".into(),
        test_entry("w1", Role::Builder, WorkerState::Done),
    );
    (dir, workers)
}

fn test_entry(id: &str, role: Role, state: WorkerState) -> Entry {
    Entry {
        slot: None,
        status: WorkerStatus {
            routing_reason: None,
            id: id.into(),
            role,
            provider: "claude".into(),
            model: None,
            ran_on: None,
            model_set: false,
            state,
            report: None,
            files: Vec::new(),
            input_tokens: 0,
            output_tokens: 0,
        },
        live: None,
        process: None,
        stop_asked: Arc::default(),
        stop_signal: Arc::new(Notify::new()),
        worktree: None,
        accepted: false,
        delivery: Delivery::Untracked,
        task: Task {
            aside: false,
            plan_revision: None,
            role,
            brief: "b".into(),
            title: None,
            group: None,
        },
        messages: Vec::new(),
        message_signal: Arc::new(Notify::new()),
        stop_note: None,
    }
}

#[tokio::test]
async fn waiting_reader_rechecks_project_limit_when_each_slot_opens() {
    let (dir, workers) = workers(false).await;
    let folder = dir.path().join(".harness");
    std::fs::create_dir(&folder).unwrap();
    let file = folder.join("settings.json");
    std::fs::write(&file, r#"{"workers":{"maxParallel":2}}"#).unwrap();
    for id in ["w1", "w2", "w3"] {
        workers
            .table()
            .insert(id.into(), test_entry(id, Role::Reader, WorkerState::Queued));
    }
    for id in ["w1", "w2"] {
        workers.admit(id, Role::Reader).await.unwrap();
        workers.set_state(id, WorkerState::Running);
    }
    let waiting = workers.admit("w3", Role::Reader);
    tokio::pin!(waiting);
    tokio::select! {
        biased;
        _ = &mut waiting => panic!("reader started with both slots occupied"),
        () = std::future::ready(()) => {}
    }
    std::fs::write(&file, r#"{"workers":{"maxParallel":1}}"#).unwrap();
    workers.finish_now("w1", WorkerState::Done, String::new());
    tokio::select! {
        biased;
        _ = &mut waiting => panic!("reader started while w2 occupied the only slot"),
        () = std::future::ready(()) => {}
    }
    assert!(workers.table()["w3"].slot.is_none());
    workers.finish_now("w2", WorkerState::Done, String::new());
    tokio::time::timeout(Duration::from_secs(5), waiting)
        .await
        .unwrap()
        .unwrap();
    assert!(workers.table()["w3"].slot.is_some());
}

#[tokio::test]
async fn a_reviewer_may_not_run_on_a_builders_provider() {
    let (_dir, strict) = workers(true).await;
    let refusal = strict.delegate("reviewer", "review it").unwrap_err();
    assert!(
        refusal.contains("may not run on claude, which built"),
        "{refusal}"
    );

    // With the rule off, the next check is the probe, which has not seen claude.
    let (_dir, relaxed) = workers(false).await;
    let refusal = relaxed.delegate("reviewer", "review it").unwrap_err();
    assert!(refusal.contains("Harness has not tested it"), "{refusal}");

    strict.new_run();
    let refusal = strict.delegate("reviewer", "review it").unwrap_err();
    assert!(
        refusal.contains("Harness has not tested it"),
        "a new run forgets the last run's builders: {refusal}"
    );
}

#[tokio::test]
async fn only_current_unread_delegates_reach_the_lead() {
    let (_dir, workers) = workers(false).await;
    for (id, role) in [
        ("builder", Role::Builder),
        ("reader", Role::Reader),
        ("review", Role::Reviewer),
        ("accepted", Role::Builder),
        ("stopped", Role::Builder),
        ("stale", Role::Reader),
        ("reassigned", Role::Builder),
        ("read", Role::Reader),
        ("failed", Role::Builder),
    ] {
        let mut row = test_entry(id, role, WorkerState::Done);
        row.delivery = Delivery::Pending(if id == "stale" { 1 } else { 2 });
        row.accepted = id == "accepted";
        row.stop_asked.store(id == "stopped", Ordering::Release);
        if role == Role::Builder {
            row.status.files.push("index.html".into());
        }
        if id == "failed" {
            row.status.state = WorkerState::Failed;
        }
        if id == "reassigned" {
            row.task.group = Some(TaskGroup {
                name: "old".into(),
                definition: Some(TaskLink {
                    take_over_from: None,
                    id: "old".into(),
                    text: "prior task".into(),
                    status: None,
                    depends_on: vec![],
                }),
            });
        }
        workers.table().insert(id.into(), row);
    }
    let mut slow = test_entry("slow", Role::Builder, WorkerState::Running);
    slow.delivery = Delivery::Pending(2);
    workers.table().insert("slow".into(), slow);
    workers
        .call("wait_workers", &json!({"ids":["read"]}))
        .await
        .unwrap();
    let ready = workers.delegated_results(2, false, || true).await;
    let mut ids: Vec<_> = ready.iter().map(|row| row.id.as_str()).collect();
    ids.sort_unstable();
    assert_eq!(ids, ["builder", "failed", "reader", "review"]);
    for id in ids {
        workers.acknowledge_result(id);
    }
    let next = workers.delegated_results(2, false, || true);
    tokio::pin!(next);
    tokio::select! {
        biased;
        _ = &mut next => panic!("no new result yet"),
        () = std::future::ready(()) => {}
    }
    workers.finish_now("slow", WorkerState::Done, "no edits needed".into());
    let late = next.await;
    assert_eq!(late.len(), 1);
    assert_eq!(late[0].report.as_deref(), Some("no edits needed"));
    workers.acknowledge_result("slow");
    assert!(
        workers
            .delegated_results(2, false, || true)
            .await
            .is_empty()
    );
}

#[tokio::test]
async fn capacity_change_wakes_a_worker_without_finishing_its_sibling() {
    let (dir, workers) = workers(false).await;
    let file = dir.path().join("settings.json");
    std::fs::write(&file, r#"{"workers":{"maxParallel":1}}"#).unwrap();
    for id in ["w1", "w2"] {
        workers
            .table()
            .insert(id.into(), test_entry(id, Role::Reader, WorkerState::Queued));
    }
    workers.admit("w1", Role::Reader).await.unwrap();
    let waiting = workers.admit("w2", Role::Reader);
    tokio::pin!(waiting);
    tokio::select! {
        biased;
        _ = &mut waiting => panic!("worker started without capacity"),
        () = std::future::ready(()) => {}
    }
    std::fs::write(file, r#"{"workers":{"maxParallel":2}}"#).unwrap();
    Workers::capacity_changed();
    tokio::time::timeout(Duration::from_secs(3), waiting)
        .await
        .unwrap()
        .unwrap();
    assert!(workers.table().values().all(|w| w.slot.is_some()));
}

#[tokio::test]
async fn cancelled_clean_and_dirty_builders_skip_checkout() {
    let (home, seed) = workers(false).await;
    let mut ctx = seed.0.context.clone();
    ctx.project = home.path().join("source");
    ctx.work_skill = PathBuf::new();
    ctx.settings.workers.max_parallel = 1;
    std::fs::write(
        &ctx.global_settings,
        serde_json::to_vec(&ctx.settings).unwrap(),
    )
    .unwrap();
    let launch = provider("claude");
    ctx.probe = Some(CapabilityMatrix {
        date: String::new(),
        os: String::new(),
        harness_version: String::new(),
        providers: vec![
            serde_json::from_value(json!({
                "provider": launch.id, "launchId":crate::versions::launch_id(&launch),
                "command": launch.command, "status":"ready", "statusDetail":"",
                "loadSession":false,"modes":[],"gateMode":"guarded",
                "checks":[{"id":"mcpTool","title":"MCP","status":"pass","detail":""}]
            }))
            .unwrap(),
        ],
    });
    ctx.providers = vec![launch];
    let project = &ctx.project;
    std::fs::create_dir(project).unwrap();
    let file = project.join("README.md");
    std::fs::write(&file, "base").unwrap();
    let git = |args: &[&str]| crate::worktree::git(project, args).unwrap();
    git(&["init", "-q"]);
    git(&["add", "."]);
    git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=t@example.invalid",
        "commit",
        "-qm",
        "start",
    ]);
    let queue = Workers::new(ctx.clone());
    queue.table().insert(
        "occupied".into(),
        test_entry("occupied", Role::Reader, WorkerState::Running),
    );
    queue.admit("occupied", Role::Reader).await.unwrap();
    let launch = || queue.delegate("builder", "Work on README").unwrap().id;
    let clean = launch();
    tokio::task::yield_now().await;
    assert!(!ctx.worktrees.exists());
    assert!(!project.join(".git/worktrees").exists());
    assert_eq!(queue.table()[&clean].status.state, WorkerState::Queued);
    queue.stop(&clean).unwrap();
    std::fs::write(&file, "edited").unwrap();
    std::fs::write(project.join("local"), "untracked").unwrap();
    let dirty = launch();
    std::fs::write(&file, "changed again").unwrap();
    tokio::task::yield_now().await;
    assert!(!ctx.worktrees.exists());
    assert!(!project.join(".git/worktrees").exists());
    assert_eq!(queue.table()[&dirty].status.state, WorkerState::Queued);
    queue.stop(&dirty).unwrap();
    tokio::time::timeout(Duration::from_secs(10), async {
        while [&clean, &dirty]
            .iter()
            .any(|id| queue.table()[*id].status.state != WorkerState::Stopped)
        {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(!ctx.worktrees.join(clean).exists());
    assert!(!ctx.worktrees.join(dirty).exists());
}
