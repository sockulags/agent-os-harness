use super::*;

fn backdate(path: &Path) {
    std::fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(UNIX_EPOCH + Duration::from_secs(1_700_000_000))
        .unwrap();
}

fn restart(dir: &Path, gate: RunGate) -> RunGate {
    let store = crate::ledger::ThreadStore::new(dir.join("threads"));
    let thread = store.create("Review", "fake", None).unwrap();
    thread.save_run_state(gate.state()).unwrap();
    let id = thread.meta().id.clone();
    drop(thread);
    let restored = store.open(&id).unwrap().run_state().unwrap().unwrap();
    RunGate::resume(gate.config, restored).unwrap()
}

#[test]
fn renewed_review_after_restart_cannot_reuse_tests_for_a_discarded_edit() {
    changed_checkout(true);
}

#[test]
fn renewed_review_after_restart_cannot_reuse_tests_for_replaced_content() {
    changed_checkout(false);
}

fn changed_checkout(restore: bool) {
    let dir = tempfile::tempdir().unwrap();
    let (root, other) = review_worktrees(&dir);
    let mut gate = linked_gate(&root, &other);
    let folder = gate.folder("linked");
    for checkout in [&root, &other] {
        let log = git(checkout, &["rev-parse", "--git-path", "logs/HEAD"]).unwrap();
        backdate(&checkout.join(log.trim_end()));
    }
    backdate(&root.join("beta-work/playbooks/feature.md"));
    let source = other.join("tracked.txt");
    std::fs::write(&source, "change A").unwrap();
    backdate(&source);
    for name in ["test.txt", "review.txt", "summary.md"] {
        std::fs::write(folder.join(name), "passed").unwrap();
    }
    backdate(&folder.join("test.txt"));
    gate.reviewer_started();
    gate.state.reviewer_completed = Some(true);
    assert!(
        gate.validate_report("linked", snapshot(&root))
            .unwrap()
            .is_none()
    );
    if restore {
        git(&other, &["restore", "tracked.txt"]).unwrap();
    } else {
        std::fs::write(&source, "change B").unwrap();
        backdate(&source);
    }
    let mut gate = restart(dir.path(), gate);
    assert!(ReviewScope::stale(&root, gate.state()));
    assert!(!gate.end_run().allowed);
    gate.reviewer_started();
    gate.state.reviewer_completed = Some(true);
    let mut gate = restart(dir.path(), gate);
    std::fs::write(folder.join("review.txt"), "reviewed again").unwrap();
    std::fs::write(folder.join("summary.md"), "renewed").unwrap();
    let rejected = gate.end_run();
    assert!(
        !rejected.allowed && rejected.message.contains("treatment"),
        "{rejected:?}"
    );
    std::fs::write(folder.join("test.txt"), "retested").unwrap();
    std::fs::write(folder.join("summary.md"), "verified").unwrap();
    assert!(gate.end_run().allowed);
}
