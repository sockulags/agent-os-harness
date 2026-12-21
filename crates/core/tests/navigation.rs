//! Only the draft preparation and checked cleanup steps, with the same
//! abandoned selection on both paths. No provider, registry or UI.
use harness_core::worktree::PreparedCheckout;
use std::{path::PathBuf, process::Command, time::Instant};

#[test]
fn navigation() {
    let source = PathBuf::from(std::env::var_os("PROBE_SOURCE").unwrap());
    let skip = std::env::var("PROBE_MODE").unwrap() == "skip";
    let tmp = tempfile::tempdir().unwrap();
    let list = || {
        let a = Command::new("git")
            .args(["worktree", "list", "--porcelain"])
            .current_dir(&source)
            .output()
            .unwrap();
        assert!(a.status.success());
        a.stdout
    };
    let before = list();
    let mut settings = harness_contracts::Settings::default();
    settings.threads.prepare_checkout = true;
    let (tx, rx) = std::sync::mpsc::channel();
    drop(tx);
    let begin = Instant::now();
    let result = if skip {
        let mut observed = false;
        let result =
            PreparedCheckout::prepare_if_current(&source, tmp.path(), &settings, &rx, || {
                observed = true;
                false
            });
        assert!(observed);
        result
    } else {
        PreparedCheckout::prepare_with_signal(&source, tmp.path(), &settings, &rx)
    };
    let elapsed = begin.elapsed().as_secs_f64() * 1000.0;
    if skip {
        assert!(result.is_none() && !tmp.path().join("thread-worktrees").exists());
    } else {
        let copy = result.unwrap();
        assert!(copy.path().join("README.md").is_file());
        let path = copy.path().to_path_buf();
        copy.discard();
        assert!(!path.exists());
    }
    let total = begin.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(list(), before);
    println!("NAV {elapsed} {total}");
}
