use super::*;
use harness_contracts::{ThreadEvent, WaitingInbox};

#[tokio::test]
async fn delivery_does_not_reorder_the_queue_or_refresh_older_messages() {
    let (_home, deps, threads) = test_threads().await;
    let store = deps.store();
    let mut a = store.create("older", "fake", None).unwrap();
    let mut b = store.create("newer", "fake", None).unwrap();
    let id = a.meta().id.clone();
    let next = b.meta().id.clone();
    let submit = |id: &str, at: &str| {
        let path = deps.home.join("threads").join(id).join("waiting.json");
        let queue = WaitingInbox {
            last_submitted_at: Some(at.into()),
            pending: vec![message("next")],
            ..Default::default()
        };
        std::fs::write(path, serde_json::to_vec(&queue).unwrap()).unwrap();
    };
    let order = |ids: &[String]| {
        rows::changed_rows(&threads, ids)
            .unwrap()
            .into_iter()
            .map(|r| r.meta.id)
            .collect::<Vec<_>>()
    };
    submit(&id, "2026-01-01T10:00:00.000Z");
    submit(&next, "2026-01-01T11:00:00.000Z");
    assert_eq!(order(&[]), [next.clone(), id.clone()]);
    let batch = threads.queued.claim_pending(&id).unwrap();
    a.append(ThreadEvent::UserMessage {
        text: "next".into(),
        attachments: vec![],
    })
    .unwrap();
    threads.queued.acknowledge(&id, &batch).unwrap();
    a.append(ThreadEvent::AgentMessage {
        text: "More news".into(),
    })
    .unwrap();
    assert_eq!(order(std::slice::from_ref(&id)), [next.clone(), id.clone()]);
    // A user addition invalidates the order even without a new ledger event.
    threads
        .queued
        .push(&id, message("user wrote again"))
        .unwrap();
    assert_eq!(order(std::slice::from_ref(&id)), [id.clone(), next.clone()]);
    b.append(ThreadEvent::TurnEnded {
        stop_reason: "end_turn".into(),
    })
    .unwrap();
    assert_eq!(order(&[]), [id, next]);
}

#[tokio::test]
async fn steering_and_batching_keep_the_original_user_time() {
    let (_home, deps, threads) = test_threads().await;
    let store = deps.store();
    let id = store
        .create("steer", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let q = &threads.queued;
    let batch = q.start_steering(&id, Some(message("hello"))).unwrap();
    let sent = q.summary(&id).0.unwrap();
    q.finish_steering(&id, &batch, false).unwrap();
    let batch = q.claim_pending(&id).unwrap();
    q.acknowledge(&id, &batch).unwrap();
    assert_eq!(thread_rows(&threads).unwrap()[0].recency(), sent);
}

#[tokio::test]
async fn only_the_user_closes_a_conversation_and_the_next_message_reopens_it() {
    let (_home, deps, threads) = test_threads().await;
    let mut thread = deps.store().create("follow up", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    let reply = || ThreadEvent::TurnEnded {
        stop_reason: "end_turn".into(),
    };
    thread.append(reply()).unwrap();
    let row = || rows::thread_rows(&threads).unwrap().pop().unwrap();
    let first = row();
    assert_eq!(first.status, ThreadStatus::Idle);
    assert!(rows::mark(&threads, &id, true, "stale").is_err());
    rows::mark(&threads, &id, true, &first.last_activity).unwrap();
    assert_eq!(row().status, ThreadStatus::Done);
    rows::mark(&threads, &id, false, "").unwrap();
    assert_eq!(row().status, ThreadStatus::Idle);
    rows::mark(&threads, &id, true, &first.last_activity).unwrap();
    thread
        .append(ThreadEvent::UserMessage {
            text: "another question".into(),
            attachments: vec![],
        })
        .unwrap();
    thread.append(reply()).unwrap();
    assert_eq!(row().status, ThreadStatus::Idle);
    let controls = threads.activate(&id).await.unwrap();
    controls.hub.hold(true);
    assert_eq!(row().status, ThreadStatus::Paused);
    assert!(rows::mark(&threads, &id, true, &row().last_activity).is_err());
    controls.hub.hold(false);
    controls.scheduled.store(true, Ordering::SeqCst);
    assert_eq!(row().status, ThreadStatus::Running);
    assert!(rows::mark(&threads, &id, true, &row().last_activity).is_err());
}
