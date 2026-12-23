use super::*;
use crate::worktree::git;

#[test]
fn truncated_untracked_paths_cannot_produce_a_clean_scan() {
    let mut review = ThreadReview::default();
    assert!(append_untracked(&mut review, "contracts/incomplete", true).is_err());
    assert!(review.files.is_empty());
    append_untracked(&mut review, "contracts/shared.schema.json\0", false).unwrap();
    assert_eq!(review.files, ["contracts/shared.schema.json"]);
}

#[test]
fn conflict_scan_compares_worktrees_but_not_unrelated_repositories() {
    let temp = tempfile::tempdir().unwrap();
    let init = |name| {
        let root = temp.path().join(name);
        std::fs::create_dir_all(root.join("crates/contracts")).unwrap();
        git(&root, &["init", "-q"]).unwrap();
        std::fs::write(root.join("crates/contracts/types.rs"), "base").unwrap();
        git(&root, &["add", "."]).unwrap();
        git(
            &root,
            &[
                "-c",
                "user.name=Harness",
                "-c",
                "user.email=harness@localhost",
                "commit",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        root
    };
    let a = init("first");
    let b = temp.path().join("second");
    git(
        &a,
        &["worktree", "add", "--detach", b.to_str().unwrap(), "HEAD"],
    )
    .unwrap();
    let c = init("unrelated");
    let scan = || {
        conflicts(
            [&a, &b, &c]
                .into_iter()
                .map(|root| {
                    let id = root.file_name().unwrap().to_string_lossy().to_string();
                    (
                        root.join("crates"),
                        RunState::default(),
                        ConflictThread {
                            title: id.clone(),
                            id,
                        },
                    )
                })
                .collect(),
        )
        .unwrap()
    };
    for root in [&a, &c] {
        std::fs::write(root.join("crates/contracts/types.rs"), "one").unwrap();
    }
    assert!(scan().is_empty());
    std::fs::write(b.join("crates/contracts/types.rs"), "two").unwrap();
    let shared = scan();
    assert_eq!(shared.len(), 1);
    assert!(shared[0].contract);
    assert_eq!(shared[0].threads.len(), 2);
    assert_eq!(shared[0].path, "crates/contracts/types.rs");
    std::fs::write(b.join("crates/contracts/types.rs"), "base").unwrap();
    assert!(scan().is_empty());
}

#[test]
fn current_run_shows_tracked_diff_and_check_without_changing_the_index() {
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    git(&project, &["init", "-q"]).unwrap();
    std::fs::write(project.join("example.txt"), "before\n").unwrap();
    git(&project, &["add", "example.txt"]).unwrap();
    git(
        &project,
        &[
            "-c",
            "user.name=Harness",
            "-c",
            "user.email=harness@localhost",
            "commit",
            "-qm",
            "start",
        ],
    )
    .unwrap();
    let base = git(&project, &["rev-parse", "HEAD"]).unwrap();
    std::fs::write(project.join("example.txt"), "after\n").unwrap();
    std::fs::write(project.join("new.txt"), "not staged\n").unwrap();
    let store = ThreadStore::new(temp.path().join("threads"));
    let mut thread = store.create("Review", "test", project.to_str()).unwrap();
    thread
        .append(ThreadEvent::Card {
            plan_revision: None,
            id: "1".into(),
            question: "Which?".into(),
            options: vec![],
            recommended: None,
            steps: vec![],
            approval: None,
        })
        .unwrap();
    thread
        .append(ThreadEvent::CardAnswer {
            id: "1".into(),
            answer: "Use A".into(),
            auto: false,
        })
        .unwrap();
    let run = RunState {
        run: Some("example".into()),
        base_commit: Some(base.trim().into()),
        ..Default::default()
    };
    thread.save_run_state(&run).unwrap();
    let id = &thread.meta().id;
    let dir = project.join(crate::run_gate::EVIDENCE).join("example");
    std::fs::create_dir_all(&dir).unwrap();
    let contents = serde_json::json!({
        "summary": "Changed the value.",
        "claims": [{
            "claim": "Shows after",
            "verdict": "VERIFIED",
            "check": "Read file",
            "baseline": {"text":"nested/before.txt"},
            "treatment": {"text":"after.txt", "image":"missing.png"}
        }]
    });
    std::fs::write(dir.join("evidence.json"), contents.to_string()).unwrap();
    std::fs::write(dir.join("summary.md"), "# Full review").unwrap();
    let compact = thread_review(&store, id, None, false).unwrap();
    assert_eq!(compact.files, ["example.txt", "new.txt"]);
    assert!(compact.diff.is_empty());
    let files = &compact.claims[0].artifacts;
    assert_eq!(files[0].side, EvidenceSide::Before);
    assert_eq!(files[2].side, EvidenceSide::After);
    std::fs::create_dir(dir.join("nested")).unwrap();
    std::fs::write(dir.join("nested/before.txt"), "old").unwrap();
    std::fs::write(dir.join("after.txt"), "new").unwrap();
    let read = |name| review_artifact(&store, id, None, "example", name);
    assert_eq!(
        read("nested/before.txt").unwrap(),
        ArtifactPreview::Text("old".into())
    );
    assert_eq!(
        read("after.txt").unwrap(),
        ArtifactPreview::Text("new".into())
    );
    assert!(read("missing.png").is_err());
    assert!(read("summary.md").is_err());
    assert!(review_artifact(&store, id, None, "other", "after.txt").is_err());
    std::fs::write(dir.join("missing.png"), b"\x89PNG\r\n\x1a\n").unwrap();
    assert!(
        matches!(read("missing.png"), Ok(ArtifactPreview::Image(url)) if url.starts_with("data:image/png;base64,"))
    );
    assert_eq!(compact.summary.as_deref(), Some("# Full review"));
    assert_eq!(compact.decisions, ["Which? Use A"]);
    let full = thread_review(&store, id, None, true).unwrap();
    assert!(full.diff.contains("+after"));
    assert!(!full.diff.contains("not staged"));
    assert!(git(&project, &["diff", "--cached"]).unwrap().is_empty());
}

#[tokio::test]
async fn generated_check_log_opens_only_in_its_own_run() {
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project");
    let store = ThreadStore::new(temp.path().join("threads"));
    let thread = store.create("Review", "test", project.to_str()).unwrap();
    let id = &thread.meta().id;
    let dir = project.join(crate::run_gate::EVIDENCE).join("r1");
    let mut settings = harness_contracts::ChecksSettings::default();
    settings
        .commands
        .insert("pass".into(), "echo all good".into());
    let checks = crate::checks::Checks::new(
        settings,
        project.clone(),
        std::time::Duration::from_secs(30),
    );
    let result = checks.run("pass", &dir).await;
    assert!(!result.is_error, "{}", result.text);
    let mut record = RunRecord {
        decisions: None,
        run: "r1".into(),
        main_provider: "test".into(),
        workers: vec![],
        checks: checks.all(),
    };
    let save = |record: &RunRecord| {
        std::fs::write(
            dir.join("harness.json"),
            serde_json::to_vec(record).unwrap(),
        )
        .unwrap();
    };
    save(&record);
    let state = RunState {
        run: Some("r1".into()),
        ..Default::default()
    };
    let review = thread_review(&store, id, Some(state.clone()), false).unwrap();
    let log = &review.claims[0].artifacts[0];
    assert_eq!(log.side, EvidenceSide::Log);
    let read = |path: &str| review_artifact(&store, id, Some(state.clone()), "r1", path);
    let content = read(&log.path).unwrap();
    assert_eq!(log.path, "checks/1-pass.log");
    assert!(matches!(content, ArtifactPreview::Text(text) if text.trim() == "all good"));
    assert!(read(&record.checks[0].log).is_err());
    record.checks[0].log = ".agent-os/evidence/r10/checks/1-pass.log".into();
    save(&record);
    let mismatched = thread_review(&store, id, Some(state.clone()), false).unwrap();
    assert!(mismatched.claims[0].artifacts.is_empty());
    assert!(read(&log.path).is_err());
}

#[test]
fn linked_review_reads_legacy_reports_only_for_ended_runs_without_current_evidence() {
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("linked");
    let legacy = project.join(".agent-os/evidence/r1");
    std::fs::create_dir_all(&legacy).unwrap();
    std::fs::create_dir(project.join("metadata")).unwrap();
    std::fs::write(project.join(".git"), "gitdir: metadata\n").unwrap();
    std::fs::write(project.join("metadata/commondir"), "..").unwrap();
    std::fs::write(legacy.join("summary.md"), "historical").unwrap();
    std::fs::write(
        legacy.join("evidence.json"),
        r#"{"claims":[{"claim":"saved","treatment":{"text":"result.txt"}}]}"#,
    )
    .unwrap();
    std::fs::write(legacy.join("result.txt"), "passed").unwrap();
    let store = ThreadStore::new(temp.path().join("threads"));
    let thread = store.create("Review", "test", project.to_str()).unwrap();
    let id = &thread.meta().id;
    let mut state = RunState {
        run: Some("r1".into()),
        phase: harness_contracts::RunPhase::Begun,
        ..Default::default()
    };
    let review = |state: &RunState| thread_review(&store, id, Some(state.clone()), false).unwrap();
    assert!(review(&state).summary.is_none());
    assert!(read_evidence(&project, "r1", "summary.md").is_err());
    state.phase = harness_contracts::RunPhase::Ended;
    assert_eq!(review(&state).summary.as_deref(), Some("historical"));
    let read = || review_artifact(&store, id, Some(state.clone()), "r1", "result.txt");
    assert_eq!(read().unwrap(), ArtifactPreview::Text("passed".into()));
    let current = project.join(".harness/evidence/r1");
    std::fs::create_dir_all(&current).unwrap();
    std::fs::write(current.join("summary.md"), "current").unwrap();
    assert_eq!(review(&state).summary.as_deref(), Some("current"));
    assert!(review(&state).claims.is_empty());
    assert!(read().is_err());
}

#[test]
fn evidence_is_bounded_and_cannot_escape_the_run() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let dir = root.join(crate::run_gate::EVIDENCE).join("example");
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("summary.md");
    File::create(&file)
        .unwrap()
        .set_len((MAX_BYTES + 1) as u64)
        .unwrap();
    assert!(
        read_evidence(root, "example", "summary.md")
            .unwrap_err()
            .contains("too large")
    );
    assert!(artifact_bytes(root, evidence_dir(root), "example", "../secret").is_err());
    assert!(artifact_bytes(root, evidence_dir(root), "example", r"..\secret").is_err());
    assert!(artifact_bytes(root, evidence_dir(root), "example", "summary.md:stream").is_err());
    assert!(artifact_bytes(root, evidence_dir(root), "example", "/secret").is_err());
    assert!(read_evidence(root, "../example", "summary.md").is_err());
    assert!(read_evidence(root, "example", "../../secret").is_err());
    #[cfg(unix)]
    {
        let other = root.join("private");
        std::fs::write(&other, "private").unwrap();
        std::os::unix::fs::symlink(other, dir.join("evidence.json")).unwrap();
        assert!(read_evidence(root, "example", "evidence.json").is_err());
    }
}
