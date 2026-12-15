use super::*;

#[test]
fn documented_obstacles_stop_follow_ups_but_never_approve_the_run() {
    let dir = tempfile::tempdir().unwrap();
    let mut gate = gate(dir.path());
    gate.set_trust(Trust::Full);
    assert!(
        gate.begin_stage(BeginArgs {
            journey: Some("something-new".into()),
            stage: Some("feature".into()),
            run: Some("blocked".into()),
            ..Default::default()
        })
        .allowed
    );
    gate.state.edited = true;
    let folder = gate.folder("blocked");
    let save = |verdict: &str, missing: &str, path: &str| {
        let data = json!({
            "claims":[{"claim":"Server responds","check":"health check","verdict":verdict,
                "missing":missing,"treatment":{"text":path}}],
            "review":{"mode":"self","result":"checked the response"}
        });
        std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
        std::fs::write(folder.join("summary.md"), "Health check").unwrap();
    };
    std::fs::write(folder.join("result.txt"), "Test server offline").unwrap();
    save("INCONCLUSIVE", "Test server offline", "result.txt");
    assert!(!gate.end_run().allowed);
    let (check, events) = gate.turn_ended();
    assert!(matches!(check, TurnCheck::Blocked(_)));
    assert!(matches!(
        events.as_slice(),
        [ThreadEvent::Gate {
            decision: Decision::Blocked,
            ..
        }]
    ));
    assert!(!gate.state.blocked.as_ref().unwrap().needs_review);
    gate.state.review_requires_changes = Some(true);
    assert!(matches!(gate.turn_ended().0, TurnCheck::Blocked(_)));
    assert!(!gate.state.blocked.as_ref().unwrap().needs_review);
    gate.state.review_requires_changes = None;
    assert_eq!(gate.state.phase, RunPhase::Begun);
    assert_eq!(gate.state.follow_ups, 0);
    for (verdict, missing, path) in [
        ("INCONCLUSIVE", "", "result.txt"),
        ("NOT VERIFIED", "failed", "result.txt"),
        ("INCONCLUSIVE", "Test server offline", "absent.txt"),
    ] {
        save(verdict, missing, path);
        assert!(!gate.end_run().allowed);
        assert!(gate.state.blocked.is_none());
    }
    save("VERIFIED", "", "result.txt");
    assert!(gate.end_run().allowed);
    assert_eq!(gate.turn_ended().0, TurnCheck::Done);
    assert_eq!(gate.state.phase, RunPhase::Ended);
}

#[test]
fn direct_changes_need_evidence_at_both_automatic_trust_levels() {
    for trust in [Trust::Standard, Trust::Full] {
        let dir = tempfile::tempdir().unwrap();
        let mut gate = gate(dir.path());
        gate.set_trust(trust);
        assert!(
            gate.check_change(&[dir.path().join("src.txt")], "edit")
                .allowed
        );
        // Compare file times on the same clock even on coarse Linux filesystems.
        let source = dir.path().join("src.txt");
        std::fs::write(&source, "change").unwrap();
        gate.state.last_change_ms = Some(mtime_ms(&source).unwrap());
        assert!(matches!(gate.turn_ended().0, TurnCheck::FollowUp(_)));
        let begin = |check: Option<&str>| BeginArgs {
            journey: Some("something-new".into()),
            stage: Some("feature".into()),
            run: Some("direct".into()),
            check: check.map(str::to_owned),
            ..BeginArgs::default()
        };
        assert!(
            gate.begin_stage(begin(Some("The saved address survives restart")))
                .allowed
        );
        assert!(!gate.begin_stage(begin(Some("Different goal"))).allowed);
        assert!(gate.begin_stage(begin(None)).allowed);
        assert!(gate.status().contains("The saved address survives restart"));
        let folder = gate.folder("direct");
        let save = |verdict: &str, path: &str, mode: &str| {
            let data = json!({
                "claims": [{"claim": "address survives", "check": "restart and read address",
                    "verdict": verdict, "treatment":{"text":path}}],
                "review": {"mode":mode, "result":"read back the address after restarting"}
            });
            std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
            std::fs::write(folder.join("summary.md"), "Address was saved").unwrap();
        };
        std::fs::write(folder.join("summary.md"), "unsubstantiated").unwrap();
        assert!(!gate.end_run().allowed);
        std::fs::write(folder.join("output.txt"), "Street 1").unwrap();
        for verdict in ["INCONCLUSIVE", "NOT VERIFIED"] {
            save(verdict, "output.txt", "self");
            assert!(!gate.end_run().allowed);
        }
        save("VERIFIED", "missing.txt", "self");
        assert!(!gate.end_run().allowed);
        save("VERIFIED", "../direct/output.txt", "self");
        assert!(!gate.end_run().allowed);
        save("VERIFIED", "output.txt", "independent");
        assert!(!gate.end_run().allowed);
        save("VERIFIED", "output.txt", "self");
        assert!(gate.end_run().allowed);
        std::fs::File::options()
            .write(true)
            .open(folder.join("summary.md"))
            .unwrap()
            .set_modified(UNIX_EPOCH)
            .unwrap();
        assert!(matches!(gate.turn_ended().0, TurnCheck::FollowUp(_)));
        assert!(gate.state().quality_issue.is_some());
        save("VERIFIED", "output.txt", "self");
        gate.state.stages.push("deliver-units".into());
        assert!(!gate.end_run().allowed);
        gate.reviewer_started();
        save("VERIFIED", "output.txt", "independent");
        assert!(!gate.end_run().allowed);
        gate.state.reviewer_completed = Some(true);
        assert!(gate.end_run().allowed);
        assert_eq!(gate.turn_ended().0, TurnCheck::Done);
        assert_eq!(gate.state().phase, RunPhase::Ended);
        assert!(gate.state().quality_issue.is_none());
    }
}

#[test]
fn verification_on_an_already_clean_checkout_excludes_an_older_recording() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    git(root, &["init", "-q"]).unwrap();
    git(
        root,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "fixture",
        ],
    )
    .unwrap();
    let tree = snapshot(root).unwrap();
    let newest = check_snapshot(&tree, tree.commit.as_deref(), "clean checkout").unwrap();
    let video = root.join("old.mp4");
    let file = std::fs::File::create(&video).unwrap();
    file.set_len(1).unwrap();
    file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1))
        .unwrap();
    drop(file);
    assert!(!current_artifact(root, "old.mp4", newest, u64::MAX, false));
    assert!(current_artifact(root, "old.mp4", newest, u64::MAX, true));
}

#[test]
fn missing_checkout_history_does_not_confirm_evidence() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    git(root, &["init", "-q"]).unwrap();
    git(root, &["config", "core.logAllRefUpdates", "false"]).unwrap();
    git(
        root,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "fixture",
        ],
    )
    .unwrap();
    let tree = snapshot(root).unwrap();
    assert!(check_snapshot(&tree, tree.commit.as_deref(), "clean checkout").is_err());
}

#[test]
fn linked_reports_require_the_thread_checkout_and_its_current_stamp() {
    let dir = tempfile::tempdir().unwrap();
    let main = dir.path();
    git(main, &["init", "-q"]).unwrap();
    std::fs::write(main.join("file"), "first").unwrap();
    git(main, &["add", "file"]).unwrap();
    git(
        main,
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
    git(main, &["worktree", "add", "--detach", "linked tree"]).unwrap();
    let project = main.join("linked tree");
    let mut gate = gate(&project);
    gate.set_trust(Trust::Full);
    assert!(
        gate.begin_stage(BeginArgs {
            journey: Some("something-new".into()),
            stage: Some("feature".into()),
            run: Some("revision".into()),
            ..Default::default()
        })
        .allowed
    );
    let folder = gate.folder("revision");
    assert!(folder.starts_with(real(&project).join(".harness/evidence")));
    assert!(!main.join(EVIDENCE).exists());
    std::fs::write(project.join("file"), "second").unwrap();
    let instructions = gate.status();
    assert!(
        instructions.contains(&folder.display().to_string()),
        "{instructions}"
    );
    assert!(instructions.contains("\"code\""), "{instructions}");
    let head = git(&project, &["rev-parse", "HEAD"]).unwrap();
    let stamp = beta_stamp(&project, Some(head.trim())).unwrap();
    let save = |code: &Path, stamp: &str| {
        let data = json!({
            "code": code,
            "claims": [{"claim":"updated","check":"inspect file","verdict":"VERIFIED",
                "treatment":{"text":"actual.txt"}}],
            "review":{"mode":"self","result":"checked neighboring files"}
        });
        std::fs::write(folder.join("actual.txt"), "second").unwrap();
        std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
        std::fs::write(folder.join("summary.md"), format!("Result\n{stamp}\n")).unwrap();
    };
    let marker = format!("<!-- agent-os-evidence: {stamp} -->");
    save(main, &marker);
    assert!(!gate.end_run().allowed);
    save(&project, "");
    assert!(!gate.end_run().allowed);
    std::fs::write(project.join("file"), "third").unwrap();
    save(&project, &marker);
    assert!(!gate.end_run().allowed);
    let current = beta_stamp(&project, Some(head.trim())).unwrap();
    save(&project, &format!("<!-- agent-os-evidence: {current} -->"));
    assert!(gate.end_run().allowed);
}

fn review_worktrees(dir: &tempfile::TempDir) -> (PathBuf, PathBuf) {
    let root = dir.path().join("main");
    let other = dir.path().join("linked checkout");
    std::fs::create_dir(&root).unwrap();
    git(&root, &["init", "-q"]).unwrap();
    std::fs::write(root.join("tracked.txt"), "original").unwrap();
    git(&root, &["add", "tracked.txt"]).unwrap();
    git(
        &root,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "fixture",
        ],
    )
    .unwrap();
    git(
        &root,
        &[
            "worktree",
            "add",
            "--detach",
            other.to_str().unwrap(),
            "HEAD",
        ],
    )
    .unwrap();
    (root, other)
}

fn linked_gate(root: &Path, other: &Path) -> RunGate {
    let mut gate = gate(root);
    gate.set_trust(Trust::Full);
    assert!(
        gate.begin_stage(BeginArgs {
            journey: Some("something-new".into()),
            stage: Some("feature".into()),
            run: Some("linked".into()),
            ..Default::default()
        })
        .allowed
    );
    let folder = gate.folder("linked");
    let data = json!({
        "claims":[
            {"claim":"Tests pass","check":"Run suite","verdict":"VERIFIED",
             "treatment":{"text":"test.txt"}},
            {"claim":"Independent review","check":format!("Worktree: {}", other.display()),
             "verdict":"VERIFIED","treatment":{"text":"review.txt"}}
        ],
        "review":{"mode":"independent","result":"approved"}
    });
    std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
    gate
}

#[test]
fn renewed_verdict_does_not_refresh_tests_from_an_older_review_checkout() {
    let dir = tempfile::tempdir().unwrap();
    let (root, other) = review_worktrees(&dir);
    let mut gate = linked_gate(&root, &other);
    let folder = gate.folder("linked");
    let base = std::time::SystemTime::now();
    let stamp = |path: &Path, seconds| {
        std::fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(base + std::time::Duration::from_secs(seconds))
            .unwrap();
    };
    for (name, seconds) in [("test.txt", 1), ("review.txt", 3), ("summary.md", 4)] {
        let path = folder.join(name);
        std::fs::write(&path, "passed").unwrap();
        stamp(&path, seconds);
    }
    let source = other.join("repair.txt");
    std::fs::write(&source, "corrected").unwrap();
    stamp(&source, 2);
    gate.reviewer_started();
    gate.state.reviewer_completed = Some(true);
    let rejected = gate.end_run();
    assert!(
        !rejected.allowed && rejected.message.contains("treatment"),
        "{rejected:?}"
    );
    stamp(&folder.join("test.txt"), 3);
    assert!(gate.end_run().allowed);
    git(&other, &["add", "repair.txt"]).unwrap();
    git(
        &other,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "fix",
        ],
    )
    .unwrap();
    let log = git(&other, &["rev-parse", "--git-path", "logs/HEAD"]).unwrap();
    gate.reviewer_started();
    gate.state.reviewer_completed = Some(true);
    // Keep the synthetic commit later than both the edits and the observed scope change.
    let commit = base.elapsed().unwrap().as_secs().max(4) + 1;
    stamp(&other.join(log.trim_end()), commit);
    assert!(!gate.end_run().allowed);
    stamp(&folder.join("summary.md"), commit + 2);
    stamp(&folder.join("review.txt"), commit + 1);
    assert!(!gate.end_run().allowed);
    stamp(&folder.join("test.txt"), commit + 1);
    assert!(gate.end_run().allowed);
}

#[test]
fn an_independent_verdict_tracks_the_named_worktree_and_unit() {
    let dir = tempfile::tempdir().unwrap();
    let (root, other) = review_worktrees(&dir);
    let mut gate = gate(&root);
    gate.state.run = Some("scope".into());
    let folder = gate.folder("scope");
    std::fs::create_dir_all(&folder).unwrap();
    let save = |unit: &str, path: &Path, missing: &str| {
        let data = json!({"claims":[{
            "claim": format!("Independent review of {unit}"),
            "check": format!("Run checks\nWorktree: {}", path.display()),
            "missing": missing
        }]});
        std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
    };
    let alias = root.join("..").join("linked checkout");
    save("U129", &alias, "Review pending");
    let scope = ReviewScope::read(&root, gate.state()).unwrap();
    assert_eq!(
        scope.checkout.canonicalize().unwrap(),
        other.canonicalize().unwrap()
    );
    save("U129", &other, "Review pending");
    let local = tree_stamp(&root).unwrap();
    gate.reviewer_started();
    save("U129", &other, "");
    assert!(!ReviewScope::stale(&root, gate.state()));
    save("U127", &other, "");
    assert!(ReviewScope::stale(&root, gate.state()));
    save("U129", dir.path(), "");
    assert!(ReviewScope::read(&root, gate.state()).is_err());
    save("U129", &other, "");
    std::fs::write(other.join("repair.txt"), "corrected").unwrap();
    assert_eq!(tree_stamp(&root).unwrap(), local);
    assert!(ReviewScope::stale(&root, gate.state()));
    gate.reviewer_started();
    assert!(!ReviewScope::stale(&root, gate.state()));
    let file = other.join("repair.txt");
    let time = file.metadata().unwrap().modified().unwrap();
    std::fs::write(&file, "regressed").unwrap();
    std::fs::File::options()
        .write(true)
        .open(&file)
        .unwrap()
        .set_modified(time)
        .unwrap();
    assert!(ReviewScope::stale(&root, gate.state()));
}

mod restarts;
