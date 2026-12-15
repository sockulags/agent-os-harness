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
