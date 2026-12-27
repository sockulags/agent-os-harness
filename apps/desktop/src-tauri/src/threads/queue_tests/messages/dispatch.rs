use super::*;

#[tokio::test]
async fn stopped_before_dispatch_puts_the_batch_back_without_a_prompt() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("stop", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let controls = threads.activate(&id).await.unwrap();
    let guard = controls.session.lock().await;
    threads.queued.push(&id, message("do not run")).unwrap();
    let (sent, mut done) = tokio::sync::mpsc::unbounded_channel();
    threads.deps.lock().unwrap().notify = Some(Arc::new(move |_| {
        let _ = sent.send(());
    }));
    threads.send_waiting(controls.clone()).unwrap();
    controls.stopped.store(true, Ordering::SeqCst);
    drop(guard);
    done.recv().await.unwrap();
    assert_eq!(threads.queued.texts(&id).unwrap(), ["do not run"]);
    assert!(deps.store().entries(&id).unwrap().is_empty());
    assert!(threads.queued.uncertain(&id).unwrap().is_none());
}

#[tokio::test]
async fn idle_dispatch_is_durable_before_the_session_lock_is_released() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("report", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let controls = threads.activate(&id).await.unwrap();
    let guard = controls.session.lock().await;
    threads
        .run_turn_with(controls.clone(), "only docs".into(), vec![])
        .unwrap();
    let restarted = Queues::new(&deps.home);
    assert_eq!(
        restarted.uncertain(&id).unwrap(),
        Some(vec![message("only docs")])
    );
    assert!(restarted.check_idle(&id).is_err());
    restarted.push(&id, message("go")).unwrap();
    assert!(restarted.claim_pending(&id).unwrap().is_empty());
    controls.stopped.store(true, Ordering::SeqCst);
    drop(guard);
}

#[test]
fn unknown_steering_survives_restart_and_holds_following_work() {
    let folder = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(folder.path().join("threads/t")).unwrap();
    let queue = Queues::new(folder.path());
    let first = message("docs only");
    queue.start_prompt("t", message("plan")).unwrap();
    assert_eq!(
        queue.start_steering("t", Some(first.clone())).unwrap(),
        std::slice::from_ref(&first)
    );
    queue.push("t", message("go")).unwrap();
    queue.acknowledge("t", &[message("plan")]).unwrap();
    let next = Queues::new(folder.path());
    assert_eq!(next.uncertain("t").unwrap(), Some(vec![first.clone()]));
    assert!(next.claim_pending("t").unwrap().is_empty());
    assert!(next.resume("t", "").is_err());
    assert!(next.start_steering("t", None).unwrap().is_empty());
    next.finish_steering("t", &[first], false).unwrap();
    assert_eq!(next.texts("t").unwrap(), ["docs only", "go"]);
}

#[test]
fn concurrent_injection_does_not_acknowledge_an_identical_prompt() {
    let folder = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(folder.path().join("threads/t")).unwrap();
    let q = Queues::new(folder.path());
    q.start_prompt("t", message("continue")).unwrap();
    q.push("t", message("continue")).unwrap();
    let rows = q.start_steering("t", None).unwrap();
    q.finish_steering("t", &rows, true).unwrap();
    assert_eq!(q.uncertain("t").unwrap(), Some(vec![message("continue")]));
}

#[tokio::test]
async fn busy_checkout_defers_followups_in_place_and_claims_the_batch_once() {
    let (home, deps, threads) = test_threads().await;
    let project = home.path().join("repo");
    std::fs::create_dir(&project).unwrap();
    let folder = project.to_str().unwrap();
    let make = |name| {
        deps.store()
            .create(name, "fake", Some(folder))
            .unwrap()
            .meta()
            .id
            .clone()
    };
    let first = threads.activate(&make("first")).await.unwrap();
    let id = make("second");
    let previous = threads.activate(&id).await.unwrap();
    previous.stopped.store(true, Ordering::SeqCst);
    first.scheduled.store(true, Ordering::SeqCst);
    assert!(!threads.defer_if_busy(&first.id, "steer", &[]).unwrap());
    assert!(
        threads
            .defer_if_busy(&id, "Is #1051 current?", &[])
            .unwrap()
    );
    let file = MediaFile {
        path: "absent.png".into(),
        kind: MediaKind::Image,
        bytes: 5,
        shape: None,
    };
    assert!(
        threads
            .defer_if_busy(&id, "attachment", std::slice::from_ref(&file))
            .unwrap()
    );
    threads.dispatch_waiting().await;
    assert!(!threads.running(&id));
    let state = open_view(&threads, id.clone()).await.unwrap();
    assert_eq!(
        state.waits_for,
        Some(harness_contracts::QueueWait::Checkout)
    );
    assert_eq!(state.queued, ["Is #1051 current?", "attachment"]);
    let status = |threads: &Threads| {
        rows::thread_rows(threads)
            .unwrap()
            .into_iter()
            .find(|row| row.meta.id == id)
            .unwrap()
            .status
    };
    assert_eq!(status(&threads), ThreadStatus::Queued);
    // A restart preserves the queue for review but cannot authorize a replay.
    let other = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    other.dispatch_waiting().await;
    assert_eq!(status(&other), ThreadStatus::Stuck);
    assert!(other.queued.uncertain(&id).unwrap().is_none());
    first.scheduled.store(false, Ordering::SeqCst);
    threads.dispatch_waiting().await;
    threads.dispatch_waiting().await;
    assert!(!threads.deferred.any());
    let controls = threads.controls(&id).unwrap();
    assert_eq!(controls.directory, project);
    let batch = threads.queued.uncertain(&id).unwrap().unwrap();
    assert_eq!(batch[0].text, "Is #1051 current?");
    assert_eq!(batch[1].attachments, [file]);
    assert!(threads.queued.claim_pending(&id).unwrap().is_empty());
}

#[tokio::test]
async fn taking_back_a_queued_question_prevents_later_delivery() {
    let (home, deps, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let project = home.path().to_owned();
    let id = deps
        .store()
        .create("same", "fake", project.to_str())
        .unwrap()
        .meta()
        .id
        .clone();
    let slot = threads.reserve_start(Some(project)).await.unwrap();
    assert!(threads.defer_if_busy(&id, "cancel me", &[]).unwrap());
    let (_, revision) = threads.queued.snapshot(&id).unwrap();
    assert_eq!(
        threads.queued.remove(&id, 0, revision).unwrap(),
        Some(message("cancel me"))
    );
    drop(slot);
    threads.dispatch_waiting().await;
    assert!(!threads.deferred.any());
    assert!(threads.controls(&id).is_none());
    assert!(threads.queued.check_idle(&id).is_ok());
}

#[tokio::test]
async fn increasing_capacity_releases_waiters_and_protects_in_flight_work() {
    let (home, deps, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let id = deps
        .store()
        .create("queued", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    assert!(threads.idle_for_update().await.is_ok());
    let first = threads.reserve_start(None).await.unwrap();
    assert!(threads.idle_for_update().await.is_err());
    let second = threads.reserve_start(None).await.unwrap();
    assert!(threads.defer_if_busy(&id, "once", &[]).unwrap());
    threads.dispatch_waiting().await;
    assert!(!threads.running(&id));
    std::fs::write(
        home.path().join("settings.json"),
        r#"{"threads":{"maxParallel":3}}"#,
    )
    .unwrap();
    threads.capacity_changed();
    threads.dispatch_waiting().await;
    drop((first, second));
    assert!(threads.running(&id));
    assert!(threads.idle_for_update().await.is_err());
    assert_eq!(
        threads.queued.uncertain(&id).unwrap().unwrap(),
        [message("once")]
    );
}

#[tokio::test]
async fn a_thread_whose_folder_is_elsewhere_is_read_only_and_says_so() {
    let (home, deps, threads) = test_threads().await;
    let folder = home.path().join("elsewhere");
    let id = deps
        .store()
        .create("imported", "fake", Some(&folder.to_string_lossy()))
        .unwrap()
        .meta()
        .id
        .clone();
    let error = threads.activate(&id).await.err().unwrap();
    assert!(error.contains("not on this computer") && error.contains("elsewhere"));
    assert_eq!(threads.admit_existing(&id).unwrap_err(), error);
    assert!(deps.store().entries(&id).is_ok());
    std::fs::create_dir(&folder).unwrap();
    assert!(threads.activate(&id).await.is_ok());
}

#[tokio::test]
async fn retry_checks_capacity_and_checkout_before_releasing_uncertain_messages() {
    use crate::threads::inbox::resolve_delivery;

    let (home, deps, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let id = deps
        .store()
        .create("retry", "fake", home.path().to_str())
        .unwrap()
        .meta()
        .id
        .clone();
    let items = threads.queued.start_prompt(&id, message("once")).unwrap();
    let _folder = threads
        .reserve_start(Some(home.path().to_owned()))
        .await
        .unwrap();
    let second = threads.reserve_start(None).await.unwrap();
    let error = resolve_delivery(&threads, &id, &items, true)
        .await
        .unwrap_err();
    assert!(error.contains("slots are busy"));
    drop(second);
    let error = resolve_delivery(&threads, &id, &items, true)
        .await
        .unwrap_err();
    assert_eq!(error, threads.admit_existing(&id).unwrap_err());
    assert_eq!(threads.queued.uncertain(&id).unwrap().unwrap(), items);
    assert!(!threads.running(&id));
    resolve_delivery(&threads, &id, &items, false)
        .await
        .unwrap();
    assert!(threads.queued.check_idle(&id).is_ok());
}
