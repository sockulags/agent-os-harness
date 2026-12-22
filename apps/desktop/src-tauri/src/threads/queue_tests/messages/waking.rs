use super::*;

fn never() -> Result<bool, String> {
    panic!("a busy thread must not be claimed")
}

#[tokio::test]
async fn wakes_only_an_idle_thread_the_user_has_not_paused_or_archived() {
    let (_home, deps, threads) = test_threads().await;
    let store = deps.store();
    let id = store.create("a", "fake", None).unwrap().meta().id.clone();
    assert!(threads.can_wake(&id) && !threads.is_gone(&id));
    assert!(threads.is_gone("missing") && !threads.can_wake("missing"));

    threads.queued.push(&id, message("mine first")).unwrap();
    assert!(!threads.wake(&id, "news".into(), never).await.unwrap());
    threads.queued.take(&id).unwrap();

    store.update_meta(&id, |meta| meta.archived = true).unwrap();
    assert!(!threads.wake(&id, "news".into(), never).await.unwrap());
    store
        .update_meta(&id, |meta| meta.archived = false)
        .unwrap();

    let controls = threads.activate(&id).await.unwrap();
    controls.scheduled.store(true, Ordering::SeqCst);
    assert!(!threads.wake(&id, "news".into(), never).await.unwrap());
    assert!(
        threads
            .schedule_waits(Some(&id))
            .unwrap()
            .contains("previous run")
    );
    controls.scheduled.store(false, Ordering::SeqCst);
    assert_eq!(threads.schedule_waits(Some(&id)), None);

    (controls.pause)().unwrap();
    assert!(!threads.wake(&id, "news".into(), never).await.unwrap());
}

#[tokio::test]
async fn news_waits_in_the_thread_when_every_slot_is_busy() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("a", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    // Someone stopped the watch while GitHub answered.
    assert!(
        !threads
            .wake(&id, "news".into(), || Ok(false))
            .await
            .unwrap()
    );
    assert!(threads.queued.check_idle(&id).is_ok());

    for _ in 0..2 {
        threads.preparing.lock().unwrap().push(Arc::new(None));
    }
    assert!(threads.schedule_waits(None).unwrap().contains("slots"));
    assert!(threads.wake(&id, "news".into(), || Ok(true)).await.unwrap());
    assert_eq!(threads.queued.texts(&id).unwrap(), ["news"]);
    assert!(!threads.can_wake(&id));
}
