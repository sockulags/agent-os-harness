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
        .run_turn_with(controls.clone(), "only docs".into(), vec![], None)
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
