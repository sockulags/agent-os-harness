use super::*;

#[tokio::test]
async fn stopping_returns_complete_pending_messages_once() {
    let (_home, deps, threads) = test_threads().await;
    let thread = deps.store().create("busy", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    drop(thread);
    threads.adopt(ThreadSession::open(deps, &id).unwrap()).await;
    let mut image = message("");
    image.attachments.push(MediaFile {
        path: "proof.png".into(),
        kind: MediaKind::Image,
        bytes: 42,
        shape: None,
    });
    let waiting = [message("Check the attached file"), image];
    for item in &waiting {
        threads.queued.push(&id, item.clone()).unwrap();
    }
    assert_eq!(threads.stop_and_restore(&id).unwrap(), waiting);
    assert!(threads.stop_and_restore(&id).unwrap().is_empty());
}

#[tokio::test]
async fn a_stale_edit_cannot_remove_the_next_message_even_when_text_is_identical() {
    let (_home, deps, threads) = test_threads().await;
    let thread = deps.store().create("draft", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    drop(thread);
    let second_window = Queues::new(&deps.home);
    let mut next = message("Check this");
    next.attachments.push(MediaFile {
        path: "next.png".into(),
        kind: MediaKind::Image,
        bytes: 42,
        shape: None,
    });
    threads.queued.push(&id, message("Check this")).unwrap();
    threads.queued.push(&id, next.clone()).unwrap();
    let stale = open_view(&threads, id.clone()).await.unwrap();
    let revision = stale.queue_revision;
    assert_eq!(stale.queued, ["Check this", "Check this"]);
    assert!(second_window.remove(&id, 0, revision).unwrap().is_some());
    assert!(threads.queued.remove(&id, 0, revision).unwrap().is_none());
    let current = open_view(&threads, id.clone()).await.unwrap();
    assert_ne!(current.queue_revision, revision);
    assert_eq!(
        threads
            .queued
            .remove(&id, 0, current.queue_revision)
            .unwrap(),
        Some(next)
    );
}
