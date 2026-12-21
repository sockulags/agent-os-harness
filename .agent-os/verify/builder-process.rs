#[tokio::test]
#[ignore]
async fn measure_builder_queue() {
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
    let src = std::env::var("STUDY_FIXTURE").unwrap();
    let commit = std::env::var("STUDY_SHA").unwrap();
    assert!(
        std::process::Command::new("git")
            .args([
                "clone",
                "--local",
                "--no-hardlinks",
                "--quiet",
                "--no-checkout",
                &src
            ])
            .arg(project)
            .status()
            .unwrap()
            .success()
    );
    crate::worktree::git(project, &["checkout", "--quiet", "--detach", &commit]).unwrap();
    assert!(
        crate::worktree::git(project, &["status", "--porcelain"])
            .unwrap()
            .is_empty()
    );
    assert!(project.join("README.md").is_file());
    std::fs::write(project.join("README.md"), "modified").unwrap();
    std::fs::write(project.join("new.txt"), "untracked").unwrap();
    let queue = Workers::new(ctx.clone());
    queue.table().insert(
        "occupied".into(),
        test_entry("occupied", Role::Reader, WorkerState::Running),
    );
    queue.admit("occupied", Role::Reader).await.unwrap();
    let launch = || queue.delegate("builder", "Work on README").unwrap().id;
    let gate = PathBuf::from(std::env::var("STUDY_CONTROL").unwrap());
    let wait_for = |name: &str| {
        let until = std::time::Instant::now() + Duration::from_secs(30);
        while !gate.join(name).exists() {
            assert!(std::time::Instant::now() < until);
            std::thread::sleep(Duration::from_millis(8));
        }
    };
    std::fs::write(gate.join("ready"), b"+").unwrap();
    wait_for("start");
    let mut ids = vec![];
    for _ in 0..6 {
        let start = std::time::Instant::now();
        ids.push(launch());
        let ms = start.elapsed().as_secs_f64() * 1000.;
        tokio::task::yield_now().await;
        assert!(
            ids.iter()
                .all(|id| queue.table()[id].status.state == WorkerState::Queued)
        );
        let copies = ids
            .iter()
            .filter(|id| ctx.worktrees.join(id).join("README.md").is_file())
            .count();
        println!("SAMPLE {}", json!({"ms":ms,"copies":copies}));
    }
    for id in &ids {
        queue.stop(id).unwrap();
    }
    tokio::time::timeout(Duration::from_secs(10), async {
        while ids
            .iter()
            .any(|id| queue.table()[id].status.state != WorkerState::Stopped)
        {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    std::fs::write(gate.join("done"), b"+").unwrap();
    wait_for("finish");
}
