use super::*;
use harness_contracts::ThreadEvent;

fn waiting(store: &harness_core::ledger::ThreadStore, path: &std::path::Path) -> String {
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
            approval: None,
            set: None,
        })
        .unwrap();
    entry.meta().id.clone()
}

#[tokio::test]
async fn stale_held_id_never_hides_another_occupied_directory() {
    let (home, deps, threads) = test_threads().await;
    let project = home.path().join("project");
    let nested = project.join("subdir");
    std::fs::create_dir_all(&nested).unwrap();
    let store = deps.store();
    let child = waiting(&store, &nested);
    let id = waiting(&store, &project);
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
        ("fake", "Harness has not tested it"),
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

#[tokio::test]
async fn rotating_projects_recheck_owners_and_evict_old_hints() {
    let (home, deps, threads) = test_threads().await;
    let store = deps.store();
    let projects: Vec<_> = (0..33).map(|i| home.path().join(i.to_string())).collect();
    let scans = || threads.rows.lock().unwrap().scans;
    let check = |project: &std::path::Path| {
        assert_eq!(threads.held_directories(project, &deps).unwrap(), [project]);
    };
    for project in &projects {
        std::fs::create_dir(project).unwrap();
        waiting(&store, project);
        check(project);
    }
    assert_eq!(scans(), 33);
    for project in &projects[1..] {
        check(project);
    }
    assert_eq!(scans(), 33);
    check(&projects[0]);
    assert_eq!(scans(), 34);
    // Reuse the recently accessed first folder after evicting another.
    check(&projects[1]);
    check(&projects[0]);
    assert_eq!(scans(), 35);
}

#[tokio::test]
async fn moved_owner_cannot_hide_another_project() {
    let (home, deps, threads) = test_threads().await;
    let store = deps.store();
    let a = home.path().join("a");
    let b = home.path().join("b");
    for path in [&a, &b] {
        std::fs::create_dir(path).unwrap();
    }
    let owner = waiting(&store, &a);
    waiting(&store, &b);
    let read = |project: &std::path::Path| threads.held_directories(project, &deps).unwrap();
    assert_eq!(read(&a), [a.as_path()]);
    assert_eq!(read(&b), [b.as_path()]);
    store
        .update_meta(&owner, |m| m.project = Some(b.display().to_string()))
        .unwrap();
    assert_eq!(read(&a), [b.as_path()]);
    waiting(&store, &a);
    assert_eq!(read(&a), [a.as_path()]);
    assert_eq!(read(&b), [b.as_path()]);
}

#[tokio::test]
#[ignore = "manual timing for alternating project lookups with a saved history"]
async fn alternating_project_history() {
    let (home, deps, threads) = test_threads().await;
    let store = deps.store();
    for _ in 0..192 {
        store.create("past", "fake", None).unwrap();
    }
    let projects: Vec<_> = (0..3)
        .map(|i| home.path().join(format!("project-{i}")))
        .collect();
    for project in &projects {
        std::fs::create_dir(project).unwrap();
        waiting(&store, project);
    }
    for round in 0..23 {
        for narrow in [round % 2 == 0, round % 2 != 0] {
            let before = threads.rows.lock().unwrap().scans;
            let start = std::time::Instant::now();
            for project in &projects {
                if narrow {
                    threads.rows.lock().unwrap().keep_latest_hint();
                }
                assert_eq!(
                    threads.held_directories(project, &deps).unwrap(),
                    [project.as_path()]
                );
            }
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            let scans = threads.rows.lock().unwrap().scans - before;
            println!("HISTORY {round} {narrow} {elapsed} {scans}");
        }
    }
}
