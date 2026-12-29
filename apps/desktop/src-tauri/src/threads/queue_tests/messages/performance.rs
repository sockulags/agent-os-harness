use super::*;

#[tokio::test]
async fn waiting_for_a_draft_does_not_hold_admission_and_releases_on_navigation() {
    let (home, _, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let folder = home.path().to_owned();
    assert!(threads.request_draft(Some(folder.clone())));
    let signal = threads.take_draft_signal();
    let wait = threads.wait_for_draft(&folder);
    tokio::pin!(wait);
    tokio::select! {
        biased;
        _ = &mut wait => panic!("a checkout is still in flight"),
        guard = threads.admission.lock() => drop(guard),
    }
    assert_eq!(signal.try_recv(), Ok(()));
    assert!(!threads.request_draft(None));
    assert_eq!(
        signal.try_recv(),
        Err(std::sync::mpsc::TryRecvError::Disconnected)
    );
    assert!(wait.await.is_some());
    threads.prepare_draft();
    assert!(threads.ready_path().is_none());
}

#[tokio::test]
async fn preparing_threads_keep_their_slot_and_folder_until_release() {
    let (home, _, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let folder = home.path().to_owned();
    let first = threads.reserve_start(Some(folder.clone())).await.unwrap();
    assert!(
        threads
            .admit(Some("another"), Some(folder.clone()))
            .is_err()
    );
    let second = threads.reserve_start(None).await.unwrap();
    assert!(threads.reserve_start(None).await.is_err());
    drop(first);
    assert_eq!(
        threads
            .admit(Some("another"), Some(folder.clone()))
            .unwrap(),
        Some(folder)
    );
    drop(second);
    assert!(
        threads
            .prepare_start("unknown".into(), None, "start".into(), Default::default())
            .await
            .is_err()
    );
    assert!(threads.preparing.lock().unwrap().is_empty());
}

#[tokio::test]
async fn targeted_sidebar_refresh_matches_a_full_read_after_pin_and_archive() {
    let (_home, deps, threads) = test_threads().await;
    let store = deps.store();
    let a = store.create("one", "fake", None).unwrap().meta().id.clone();
    let b = store.create("two", "fake", None).unwrap().meta().id.clone();
    assert_eq!(
        rows::changed_rows(&threads, std::slice::from_ref(&a))
            .unwrap()
            .len(),
        2
    );
    store.update_meta(&a, |m| m.pinned = true).unwrap();
    store.update_meta(&b, |m| m.archived = true).unwrap();
    let changed = rows::changed_rows(&threads, &[a, b]).unwrap();
    assert_eq!(changed.len(), 1);
    assert!(changed[0].meta.pinned);
    assert_eq!(changed, thread_rows(&threads).unwrap());
}

#[tokio::test]
#[ignore = "manual timing on a local Git fixture"]
async fn isolated_thread_latency() {
    for width in [1, 3] {
        time_launches(width, false, None).await;
    }
}

#[tokio::test]
#[ignore = "manual timing on a local Git fixture with draft preparation enabled"]
async fn prepared_checkout_latency() {
    time_launches(1, true, None).await;
}

#[tokio::test]
#[ignore = "manual timing on the same Git fixture with a concurrent worker override"]
async fn concurrent_worker_latency() {
    for width in [1, 3] {
        time_launches(width, false, Some(1)).await;
    }
}

async fn time_launches(width: usize, warm: bool, concurrent_workers: Option<u32>) {
    let (home, mut deps, _) = test_threads().await;
    deps.settings.threads.max_parallel = 3;
    deps.settings.threads.concurrent_checkout_workers = concurrent_workers;
    deps.settings.threads.prepare_checkout = warm;
    std::fs::write(
        home.path().join("settings.json"),
        serde_json::to_vec(&deps.settings).unwrap(),
    )
    .unwrap();
    deps.probe = Some(CapabilityMatrix {
        date: String::new(),
        os: String::new(),
        harness_version: String::new(),
        providers: vec![ready(&deps.providers[0])],
    });
    let threads = Arc::new(Threads::new(
        deps.clone(),
        deps.providers.clone(),
        Default::default(),
    ));
    let project = home.path().join("repo");
    assert!(
        std::process::Command::new("git")
            .args(["clone", "--quiet", "--local", "--no-hardlinks"])
            .arg(std::env::var_os("STUDY_FIXTURE").unwrap())
            .arg(&project)
            .status()
            .unwrap()
            .success()
    );
    let mut waiting = deps
        .store()
        .create("busy", "fake", Some(&project.display().to_string()))
        .unwrap();
    waiting
        .append(harness_contracts::ThreadEvent::Card {
            id: "q".into(),
            plan_revision: None,
            question: "Which layout?".into(),
            options: vec!["A".into(), "B".into()],
            recommended: None,
            steps: vec![],
            approval: None,
            set: None,
        })
        .unwrap();
    for i in 0..23 {
        let preparing = Instant::now();
        let ready = if warm {
            assert!(threads.request_draft(Some(project.clone())));
            threads.prepare_draft();
            Some(threads.ready_path().expect("prepared checkout"))
        } else {
            None
        };
        let preparation = preparing.elapsed();
        // Periodic stalls can land on every second checkout. Give Git and Harness
        // ten first starts each across the twenty measured pairs after warmup.
        let paired = !warm && width == 1;
        let git_first = i % 2 == 0;
        let measure_git = || git_floor(&project, &home.path().join(format!("floor-{i}")), &deps, i);
        if paired && git_first {
            measure_git();
        }
        let start = Instant::now();
        let mut jobs = tokio::task::JoinSet::new();
        for _ in 0..width {
            let owner = threads.clone();
            let folder = project.clone();
            jobs.spawn(async move {
                let (session, _, _slot) = owner
                    .prepare_start(
                        "fake".into(),
                        Some(folder),
                        "Start".into(),
                        Default::default(),
                    )
                    .await
                    .unwrap();
                let _guard = owner.admission.lock().await;
                owner.adopt(session).await.directory.clone()
            });
        }
        let mut copies = std::collections::HashSet::new();
        while let Some(result) = jobs.join_next().await {
            assert!(copies.insert(result.unwrap()));
        }
        let elapsed = start.elapsed();
        assert_eq!(copies.len(), width);
        if let Some(expected) = ready {
            assert!(
                copies.contains(&expected),
                "the timed session must use the prepared checkout"
            );
            println!(
                "PREPARED {i} {} {}",
                preparation.as_secs_f64() * 1000.,
                elapsed.as_secs_f64() * 1000.
            );
        }
        for copy in copies {
            assert_ne!(copy, project);
            assert!(copy.join("README.md").is_file());
        }
        if !warm {
            println!("WORKSPACE {width} {i} {}", elapsed.as_secs_f64() * 1000.);
        }
        if paired && !git_first {
            measure_git();
        }
    }
}

// The same checkout without Harness, interleaved so both see the same host stalls.
fn git_floor(project: &std::path::Path, target: &std::path::Path, deps: &SessionDeps, i: usize) {
    let workers = format!(
        "checkout.workers={}",
        deps.settings.threads.checkout_workers
    );
    let start = Instant::now();
    assert!(
        std::process::Command::new("git")
            .arg("-C")
            .arg(project)
            .args(["-c", &workers, "worktree", "add", "--detach", "--quiet"])
            .arg(target)
            .arg("HEAD")
            .status()
            .unwrap()
            .success()
    );
    println!("FLOOR {i} {}", start.elapsed().as_secs_f64() * 1000.);
}

pub(super) fn assert_rejected_draft_released(
    deps: &SessionDeps,
    prepared: harness_core::worktree::PreparedCheckout,
) {
    let unpublished = prepared.path().to_owned();
    assert!(
        ThreadSession::from_prepared(
            deps.clone(),
            "unknown-provider",
            prepared,
            "rejected",
            ThreadChoice::default(),
        )
        .is_err()
    );
    assert!(!unpublished.exists());
    assert_eq!(deps.store().list().unwrap().len(), 1);
}

#[tokio::test]
async fn a_single_draft_never_queues_sibling_starts_and_a_cancelled_claim_can_be_reused() {
    let (home, _, threads) = test_threads().await;
    let folder = home.path();
    assert!(threads.request_draft(Some(folder.to_owned())));
    let signal = threads.take_draft_signal();
    for _ in 0..2 {
        let wait = threads.wait_for_draft(folder);
        tokio::pin!(wait);
        tokio::select! {
            biased;
            _ = &mut wait => panic!("the claimant must wait for the pending copy"),
            () = std::future::ready(()) => {}
        }
        assert_eq!(signal.try_recv(), Ok(()));
        for _ in 0..2 {
            tokio::select! {
                biased;
                claim = threads.wait_for_draft(folder) => assert!(claim.is_none()),
                () = std::future::ready(()) => panic!("a sibling waited for a claimed draft"),
            }
        }
        assert!(signal.try_recv().is_err());
        // Dropping the future must make the same pending request claimable.
    }
    assert!(!threads.request_draft(None));
    threads.prepare_draft();
}

#[tokio::test]
async fn each_reservation_observes_the_latest_valid_limit() {
    let (home, mut deps, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let file = home.path().join("settings.json");
    let first = threads.reserve_start(None).await.unwrap();
    deps.settings.threads.max_parallel = 1;
    deps.settings.threads.prepare_checkout = true;
    std::fs::write(&file, serde_json::to_vec(&deps.settings).unwrap()).unwrap();
    assert!(threads.reserve_start(None).await.is_err());
    std::fs::write(&file, "{").unwrap();
    assert!(threads.reserve_start(None).await.is_err());
    {
        let (current, valid) = threads.refresh_settings();
        assert!(!valid);
        assert!(current.settings.threads.prepare_checkout);
        assert_eq!(current.settings.threads.max_parallel, 1);
    }
    deps.settings.threads.max_parallel = 2;
    std::fs::write(&file, serde_json::to_vec(&deps.settings).unwrap()).unwrap();
    let second = threads.reserve_start(None).await.unwrap();
    drop((first, second));
}

#[tokio::test]
async fn returning_to_the_same_folder_does_not_revive_a_retired_draft() {
    let (home, _, threads) = test_threads().await;
    let a = home.path().join("a");
    let b = home.path().join("b");
    assert!(threads.request_draft(Some(a.clone())));
    let first = threads.take_draft_signal();
    assert!(threads.draft_current(&a));
    assert!(!threads.request_draft(Some(a.clone())));
    assert!(threads.draft_current(&a));
    assert!(!threads.request_draft(Some(b)));
    assert!(!threads.draft_current(&a));
    assert!(!threads.request_draft(Some(a.clone())));
    assert!(!threads.draft_current(&a));
    assert_eq!(
        first.try_recv(),
        Err(std::sync::mpsc::TryRecvError::Disconnected)
    );
    let _new = threads.take_draft_signal();
    assert!(threads.draft_current(&a));
    assert!(!threads.request_draft(None));
    assert!(!threads.draft_current(&a));
    threads.prepare_draft();
    assert!(threads.ready_path().is_none());
}
