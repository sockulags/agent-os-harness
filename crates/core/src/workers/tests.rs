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
        project: dir.path().to_path_buf(),
        work_skill: dir.path().to_path_buf(),
        worktrees: dir.path().join("worktrees"),
        mcp: Arc::new(McpServer::start(&Default::default()).await.unwrap()),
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
    assert!(refusal.contains("probe has not checked it"), "{refusal}");

    strict.new_run();
    let refusal = strict.delegate("reviewer", "review it").unwrap_err();
    assert!(
        refusal.contains("probe has not checked it"),
        "a new run forgets the last run's builders: {refusal}"
    );
}

#[tokio::test]
async fn overnight_reports_only_new_unaccepted_current_builder_edits_once() {
    let (_dir, workers) = workers(false).await;
    for id in ["ready", "accepted", "stopped", "stale", "unchanged"] {
        let mut row = test_entry(id, Role::Builder, WorkerState::Done);
        row.accepted = id == "accepted";
        row.task.plan_revision = Some(if id == "stale" { 1 } else { 2 });
        row.stop_asked.store(id == "stopped", Ordering::Release);
        if id != "unchanged" {
            row.status.files.push("index.html".into());
        }
        workers.table().insert(id.into(), row);
    }
    workers.table().insert(
        "slow".into(),
        test_entry("slow", Role::Builder, WorkerState::Running),
    );
    let mut pending = workers
        .table()
        .keys()
        .cloned()
        .collect::<std::collections::BTreeSet<_>>();
    assert_eq!(
        workers.new_builder_results(&pending, 2, &[], || true).await,
        ["ready"]
    );
    pending.remove("ready");
    workers.table().remove("slow");
    assert!(
        workers
            .new_builder_results(&pending, 2, &[], || true)
            .await
            .is_empty()
    );
}
