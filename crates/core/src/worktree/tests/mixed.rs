use super::*;

#[test]
fn an_exact_match_preserves_the_order_of_path_errors() {
    let repo = repo();
    let root = repo.path().join("project");
    let missing = repo.path().join("gone");
    let other = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    let before = [other.path(), &missing, &root];
    assert!(checkout_in_use(&root, &before).is_err());
    assert!(thread_directory(&root, &before, home.path(), true).is_err());
    assert!(!home.path().join("thread-worktrees").exists());

    let nested = root.join("src");
    for held in [
        [other.path(), root.as_path(), &missing],
        [nested.as_path(), &missing, &root],
    ] {
        assert!(checkout_in_use(&root, &held).unwrap());
        assert!(thread_directory(&root, &held, home.path(), false).is_err());
        let copy = thread_directory(&root, &held, home.path(), true).unwrap();
        assert_eq!(std::fs::read(copy.join("README.md")).unwrap(), b"readme\n");
        std::fs::write(copy.join("README.md"), "private edit").unwrap();
        assert_eq!(std::fs::read(root.join("README.md")).unwrap(), b"readme\n");
        assert!(!exact::known_root(&copy, &[other.path(), &copy]));
        assert!(checkout_in_use(&copy, &[other.path(), &copy]).unwrap());
    }
}

#[test]
fn mixed_busy_folders_do_not_start_a_discovery_process() {
    // Keep trace configuration in the test child, away from concurrent tests.
    if let Some(root) = std::env::var_os("HARNESS_MIXED_TEST_PROJECT") {
        let root = PathBuf::from(root);
        let other = tempfile::tempdir().unwrap();
        let held = [other.path(), &root];
        let trace = PathBuf::from(std::env::var_os("GIT_TRACE2_EVENT").unwrap());
        assert!(exact::known_root(&root, &held));
        assert!(checkout_in_use(&root, &held).unwrap());
        assert!(!trace.exists());
        let home = tempfile::tempdir().unwrap();
        let copy = thread_directory(&root, &held, home.path(), true).unwrap();
        let contents = std::fs::read_to_string(&trace).unwrap();
        assert!(contents.contains("\"worktree\",\"add\""));
        assert!(!contents.contains("\"rev-parse\",\"--show-toplevel\""));
        // A nested selection still needs Git discovery and is held too.
        assert!(checkout_in_use(&root.join("src"), &held).unwrap());
        let full = std::fs::read_to_string(trace).unwrap();
        assert!(full[contents.len()..].contains("\"rev-parse\",\"--show-toplevel\""));
        assert_eq!(
            git(&copy, &["rev-parse", "HEAD"]).unwrap(),
            git(&root, &["rev-parse", "HEAD"]).unwrap()
        );
        return;
    }
    let dir = repo();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "worktree::tests::mixed::mixed_busy_folders_do_not_start_a_discovery_process",
        ])
        .env("HARNESS_MIXED_TEST_PROJECT", dir.path().join("project"))
        .env("GIT_TRACE2_EVENT", dir.path().join("trace.txt"))
        .env_remove("HARNESS_THREAD_HOME")
        .env_remove("HARNESS_THREAD_ROOTS")
        .env_remove("GIT_CEILING_DIRECTORIES")
        .env_remove("HARNESS_GIT_LAUNCHER")
        .status()
        .unwrap();
    assert!(status.success());
    assert!(dir.path().join("trace.txt").is_file());
}
