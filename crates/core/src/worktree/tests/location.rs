use super::*;

// Set process-wide environment only in a child test. Other tests use their
// ordinary home in parallel and never race a global set_var/remove_var.
#[test]
fn selected_home_keeps_policy_and_independent_files() {
    if std::env::var_os("HARNESS_TEST_LOCATION_CHILD").is_none() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("private copies");
        std::fs::create_dir(&dir).unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "worktree::tests::location::selected_home_keeps_policy_and_independent_files",
            ])
            .env_remove("HARNESS_THREAD_ROOTS")
            .env("HARNESS_THREAD_HOME", &dir)
            .env("HARNESS_TEST_LOCATION_CHILD", "yes")
            .status()
            .unwrap();
        assert!(status.success());
        assert!(dir.join("thread-worktrees").is_dir());
        return;
    }
    let home = tempfile::tempdir().unwrap();
    let folder = PathBuf::from(std::env::var_os("HARNESS_THREAD_HOME").unwrap());
    let repository = repo();
    let project = repository.path().join("project");
    std::fs::create_dir(project.join(".harness")).unwrap();
    std::fs::write(
        project.join(".harness/settings.json"),
        r#"{"roles":{"allowedProviders":["local"]}}"#,
    )
    .unwrap();
    let copy = || thread_directory(&project, &[&project], home.path(), true).unwrap();
    let settings = harness_contracts::ThreadsSettings {
        prepare_checkout: true,
        ..Default::default()
    };
    let draft = PreparedCheckout::prepare(&project, home.path(), &settings).unwrap();
    let ready = draft.check().unwrap();
    assert_eq!(
        ready.path.parent().unwrap(),
        folder.join("thread-worktrees")
    );
    draft.discard();
    assert!(!ready.path.exists());
    let first = copy();
    let second = copy();
    assert_ne!(first, second);
    for work in [&first, &second] {
        assert_eq!(work.parent().unwrap(), folder.join("thread-worktrees"));
        assert_eq!(
            origin_project(work).canonicalize().unwrap(),
            project.canonicalize().unwrap()
        );
        assert_eq!(thread_providers(work).unwrap().unwrap(), ["local"]);
        assert_eq!(
            git(work, &["rev-parse", "--abbrev-ref", "HEAD"])
                .unwrap()
                .trim(),
            "HEAD"
        );
    }
    assert!(!home.path().join("thread-worktrees").exists());
    std::fs::write(first.join("README.md"), "one").unwrap();
    assert!(!release_thread_copy(&first).unwrap());
    assert!(release_thread_copy(&second).unwrap());
    assert!(!second.with_extension("providers.json").exists());
    assert_eq!(
        std::fs::read_to_string(project.join("README.md")).unwrap(),
        "readme\n"
    );
    assert_eq!(
        std::fs::read_to_string(first.join("README.md")).unwrap(),
        "one"
    );
}

#[test]
fn concurrent_starts_follow_their_own_roots() {
    if std::env::var_os("HARNESS_TEST_ROOTS_CHILD").is_none() {
        let a = repo();
        let b = repo();
        let fallback = tempfile::tempdir().unwrap();
        let list = std::env::join_paths([a.path(), b.path()]).unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "worktree::tests::location::concurrent_starts_follow_their_own_roots",
            ])
            .env("HARNESS_THREAD_ROOTS", list)
            .env("HARNESS_THREAD_HOME", fallback.path())
            .env("HARNESS_TEST_ROOTS_CHILD", "yes")
            .status()
            .unwrap();
        assert!(status.success());
        for dir in [a.path(), b.path(), fallback.path()] {
            assert!(dir.join("thread-worktrees").is_dir());
        }
        return;
    }
    let roots = std::env::var_os("HARNESS_THREAD_ROOTS").unwrap();
    let home = tempfile::tempdir().unwrap();
    let other = repo();
    let destinations = std::env::split_paths(&roots)
        .map(|root| (root.join("project"), root))
        .chain([(
            other.path().join("project"),
            PathBuf::from(std::env::var_os("HARNESS_THREAD_HOME").unwrap()),
        )]);
    std::thread::scope(|scope| {
        let home = home.path();
        for (project, root) in destinations {
            scope.spawn(move || {
                let allowed = project.join(".harness");
                std::fs::create_dir_all(&allowed).unwrap();
                std::fs::write(
                    allowed.join("settings.json"),
                    r#"{"roles":{"allowedProviders":["local"]}}"#,
                )
                .unwrap();
                let ready = PreparedCheckout::prepare(
                    &project,
                    home,
                    &harness_contracts::ThreadsSettings {
                        prepare_checkout: true,
                        ..Default::default()
                    },
                )
                .unwrap();
                let copy = thread_directory(&project, &[&project], home, true).unwrap();
                assert_eq!(copy.parent().unwrap(), root.join("thread-worktrees"));
                assert!(copy.with_extension("providers.json").is_file());
                let draft = ready.check().unwrap();
                assert_eq!(draft.path.parent(), copy.parent());
                assert_ne!(draft.path, copy);
                std::fs::write(copy.join("README.md"), "one thread").unwrap();
                for dir in [&draft.path, &project] {
                    assert_eq!(
                        std::fs::read_to_string(dir.join("README.md")).unwrap(),
                        "readme\n"
                    );
                }
                ready.discard();
                assert!(!draft.path.exists());
                assert!(!release_thread_copy(&copy).unwrap());
            });
        }
    });
    assert!(!home.path().join("thread-worktrees").exists());
}
