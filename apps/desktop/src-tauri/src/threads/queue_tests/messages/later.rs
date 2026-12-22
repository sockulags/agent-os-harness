use super::*;
use harness_contracts::QueueWait;

fn seconds() -> u64 {
    harness_core::clock::now_millis() / 1000
}

fn make(deps: &SessionDeps) -> String {
    let thread = deps.store().create("later", "fake", None).unwrap();
    thread.meta().id.clone()
}

#[tokio::test]
async fn a_message_stays_until_its_time_and_is_then_claimed_once() {
    let (_home, deps, threads) = test_threads().await;
    let id = make(&deps);
    let at = seconds() + 3600;
    threads.defer_until(&id, "go on", &[], at).unwrap();
    threads.dispatch_waiting().await;
    assert!(!threads.running(&id));
    let view = open_view(&threads, id.clone()).await.unwrap();
    assert_eq!(view.waits_for, Some(QueueWait::Time { at }));
    assert_eq!(view.queued, ["go on"]);
    assert!(threads.has_work() && !threads.can_wake(&id));
    let row = rows::thread_rows(&threads).unwrap().pop().unwrap();
    assert_eq!(row.status, ThreadStatus::Queued);

    // An ordinary message lines up behind it and keeps the chosen time.
    assert!(threads.defer_if_busy(&id, "and test", &[]).unwrap());
    threads.dispatch_waiting().await;
    assert_eq!(
        threads.deferred.waits_for(&id),
        Some(QueueWait::Time { at })
    );

    // A restart keeps the text for review and sends nothing by itself.
    let other = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    other.dispatch_waiting().await;
    assert!(!other.running(&id));
    assert_eq!(other.queued.texts(&id).unwrap(), ["go on", "and test"]);

    let past = seconds() - 1;
    threads.defer_until(&id, "now", &[], past).unwrap();
    threads.dispatch_waiting().await;
    assert!(threads.running(&id) && !threads.deferred.any());
    assert_eq!(
        threads.queued.uncertain(&id).unwrap().unwrap(),
        [message("go on"), message("and test"), message("now")]
    );
}

#[tokio::test]
async fn the_clock_sends_it_without_another_event() {
    let (_home, deps, threads) = test_threads().await;
    let threads = Arc::new(threads);
    let id = make(&deps);
    let (tell, mut changed) = tokio::sync::mpsc::unbounded_channel();
    threads.deps.lock().unwrap().notify = Some(Arc::new(move |_| {
        let _ = tell.send(());
    }));
    threads.watch_checkout();
    threads
        .defer_until(&id, "go on", &[], seconds() + 2)
        .unwrap();
    tokio::time::timeout(Duration::from_secs(20), async {
        while threads.deferred.any() {
            changed.recv().await.unwrap();
        }
    })
    .await
    .unwrap();
    assert!(threads.queued.texts(&id).unwrap().is_empty());
}

#[tokio::test]
async fn sending_or_taking_back_by_hand_ends_the_wait() {
    let (_home, deps, threads) = test_threads().await;
    let at = seconds() + 3600;
    let sent = make(&deps);
    threads.defer_until(&sent, "sooner", &[], at).unwrap();
    let controls = threads.activate(&sent).await.unwrap();
    threads.send_waiting(controls).unwrap();
    assert!(threads.running(&sent) && !threads.deferred.any());
    assert!(threads.defer_until(&sent, "again", &[], at).is_err());

    let taken = make(&deps);
    threads.defer_until(&taken, "never mind", &[], at).unwrap();
    let (_, revision) = threads.queued.snapshot(&taken).unwrap();
    threads.queued.remove(&taken, 0, revision).unwrap();
    threads.dispatch_waiting().await;
    assert!(!threads.deferred.any() && !threads.running(&taken));
}

#[tokio::test]
async fn a_new_thread_can_keep_its_first_message_until_later() {
    let (_home, mut deps, _) = test_threads().await;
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
    let at = seconds() + 3600;
    let choice = ThreadChoice {
        model: None,
        thought_level: None,
        trust: Trust::Ask,
    };
    let id = threads
        .begin(
            "fake".into(),
            None,
            "first".into(),
            choice,
            vec![],
            Some(at),
        )
        .await
        .unwrap();
    assert!(!threads.running(&id));
    assert_eq!(threads.queued.texts(&id).unwrap(), ["first"]);
    assert_eq!(
        threads.deferred.waits_for(&id),
        Some(QueueWait::Time { at })
    );
    assert_eq!(deps.store().meta(&id).unwrap().title, "first");
}
