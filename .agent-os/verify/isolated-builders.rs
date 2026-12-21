#[tokio::test]
#[ignore]
async fn check_admitted_builder_isolation() {
    use std::fs;
    let (home, seed) = workers(false).await;
    let mut ctx = seed.0.context.clone();
    ctx.settings.workers.max_parallel = 3;
    fs::write(
        &ctx.global_settings,
        serde_json::to_vec(&ctx.settings).unwrap(),
    )
    .unwrap();
    ctx.project = home.path().join("repo");
    let project = ctx.project.clone();
    let fixture = std::env::var("STUDY_SHA").unwrap();
    assert!(
        std::process::Command::new("git")
            .current_dir(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args([
                "clone",
                "--local",
                "--no-hardlinks",
                "--quiet",
                "--no-checkout",
                "."
            ])
            .arg(&project)
            .status()
            .unwrap()
            .success()
    );
    let git = |root: &std::path::Path, args: &[&str]| {
        crate::worktree::git(root, args).unwrap().trim().to_owned()
    };
    git(&project, &["checkout", "--quiet", "--detach", &fixture]);
    let queue = Workers::new(ctx.clone());
    fs::write(project.join("README.md"),"delegated").unwrap();
    fs::write(project.join("untracked.txt"),"delegated untracked").unwrap();
    let base = fs::read(project.join("README.md")).unwrap();
    let mut prepared = Vec::new();
    for id in ["one", "two", "three"] {
        let (early, input) = queue.builder_input(Role::Builder, id).unwrap();
        assert!(early.is_none() && input.is_some());
        queue.table().insert(
            id.to_owned(),
            test_entry(id, Role::Builder, WorkerState::Queued),
        );
        prepared.push((id, input));
    }
    assert!(!ctx.worktrees.exists());
    fs::write(project.join("README.md"), "subsequent commit").unwrap();
    git(
        &project,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qam",
            "advance",
        ],
    );
    assert_ne!(git(&project, &["rev-parse", "HEAD"]), fixture);
    fs::write(project.join("README.md"), "local edit").unwrap();
    fs::write(project.join("untracked.txt"),"later untracked").unwrap();
    let mut tasks = tokio::task::JoinSet::new();
    for (id, input) in prepared {
        let workers = queue.clone();
        tasks.spawn(async move {
            let permit = workers.admit(id, Role::Builder).await.unwrap();
            let (path, _) = workers
                .start_admitted(id, permit, input)
                .await
                .expect("builder admitted");
            (id, path)
        });
    }
    let mut results = vec![];
    while let Some(task) = tasks.join_next().await {
        let (id, path) = task.unwrap();
        assert_eq!(path, ctx.worktrees.join(id));
        assert_eq!(fs::read(path.join("README.md")).unwrap(), base);
        assert_eq!(fs::read(path.join("untracked.txt")).unwrap(),b"delegated untracked");
        assert_eq!(git(&path, &["rev-parse", "HEAD^"]), fixture);
        assert_eq!(
            git(&path, &["rev-parse", "--symbolic-full-name", "HEAD"]),
            "HEAD"
        );
        assert!(git(&path, &["status", "--porcelain"]).is_empty());
        fs::write(path.join("README.md"), id).unwrap();
        results.push((id, path));
    }
    assert_eq!(results.len(), 3);
    assert_eq!(
        fs::read_to_string(project.join("README.md")).unwrap(),
        "local edit"
    );
    for (id, path) in &results {
        assert_eq!(fs::read_to_string(path.join("README.md")).unwrap(), *id);
        assert!(queue.table()[*id].slot.is_some());
    }
    println!(
        "ISOLATION {}",
        json!({"fixture":fixture,"workers":results.len(),"detached":true,"unchanged_source":true,"distinct_writes":true,"commit_advanced":true})
    );
}
