use super::*;
use harness_contracts::ThreadEvent;

#[tokio::test]
async fn stale_held_id_never_hides_another_occupied_directory() {
    let (home, deps, threads) = test_threads().await;
    let project = home.path().join("project");
    let nested = project.join("subdir");
    std::fs::create_dir_all(&nested).unwrap();
    let store = deps.store();
    let waiting = |path: &std::path::Path| {
        let mut entry = store
            .create("busy", "fake", Some(&path.display().to_string()))
            .unwrap();
        entry
            .append(ThreadEvent::Card {
                id: "q".into(),
                plan_revision: None,
                question: "Which?".into(),
                options: vec!["A".into(), "B".into()],
                recommended: None,
                steps: vec![],
            })
            .unwrap();
        entry.meta().id.clone()
    };
    let child = waiting(&nested);
    let id = waiting(&project);
    let read = || threads.held_directories(&project, &deps).unwrap();
    assert_eq!(read(), vec![project.clone()]);
    assert_eq!(read(), vec![project.clone()]);
    store.update_meta(&id, |m| m.archived = true).unwrap();
    assert_eq!(read(), vec![nested]);
    store.update_meta(&child, |m| m.archived = true).unwrap();
    assert!(read().is_empty());
    store.update_meta(&id, |m| m.archived = false).unwrap();
    assert_eq!(read(), vec![project]);
}

#[tokio::test]
async fn invalid_provider_releases_slot_without_starting_git() {
    let (home, _, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let project = Some(home.path().to_owned());
    let _other = threads.reserve_start(project.clone()).await.unwrap();
    for (provider, reason) in [
        ("missing", "no provider named"),
        ("fake", "the probe has not checked"),
    ] {
        let failure = threads
            .prepare_start(
                provider.into(),
                project.clone(),
                "go".into(),
                Default::default(),
            )
            .await
            .err()
            .unwrap();
        assert!(failure.contains(reason), "{failure}");
        assert_eq!(threads.preparing.lock().unwrap().len(), 1);
        assert!(!home.path().join("thread-worktrees").exists());
    }
}
