use super::*;
use harness_contracts::{Role, ThreadEvent, WorkerState};
use harness_core::ledger::Thread;
use std::io::Write;

async fn running(deps: &SessionDeps, threads: &Threads) -> (Arc<Controls>, Thread) {
    let id = deps.store().create("Long", "fake", None).unwrap();
    let id = id.meta().id.clone();
    let session = ThreadSession::open(deps.clone(), &id).unwrap();
    let controls = threads.adopt(session).await;
    controls.scheduled.store(true, Ordering::SeqCst);
    (controls, deps.store().open(&id).unwrap())
}

fn said(text: &str) -> ThreadEvent {
    ThreadEvent::UserMessage {
        text: text.into(),
        attachments: vec![],
    }
}

fn tool(id: usize) -> ThreadEvent {
    ThreadEvent::ToolCall {
        id: format!("c{id}"),
        title: format!("Read file {id}"),
        kind: "read".into(),
        status: "pending".into(),
        diffs: vec![],
    }
}

/// The rows after a change, compared with those of a Harness that just started.
fn fresh(threads: &Threads, id: &str) -> Vec<ThreadRow> {
    let rows = rows::changed_rows(threads, &[id.to_owned()]).unwrap();
    let kept = std::mem::take(&mut *threads.rows.lock().unwrap());
    assert_eq!(rows, thread_rows(threads).unwrap());
    *threads.rows.lock().unwrap() = kept;
    rows
}

#[tokio::test]
async fn more_running_threads_than_any_cache_holds_are_each_replayed_once() {
    let (_home, deps, threads) = test_threads().await;
    let mut open = Vec::new();
    for _ in 0..8 {
        open.push(running(&deps, &threads).await);
    }
    for _ in 0..30 {
        deps.store().create("Idle", "fake", None).unwrap();
    }
    thread_rows(&threads).unwrap();
    let first = threads.rows.lock().unwrap().replays;
    assert_eq!(first, 38);
    for n in 0..5 {
        for (_, thread) in &mut open {
            thread.append(tool(n)).unwrap();
            let id = thread.meta().id.clone();
            let rows = rows::changed_rows(&threads, &[id]).unwrap();
            assert_eq!(
                rows.iter()
                    .find(|r| r.meta.id == thread.meta().id)
                    .unwrap()
                    .now,
                Some(format!("Read file {n}"))
            );
        }
        // A full list between events does not push running threads out.
        thread_rows(&threads).unwrap();
    }
    assert_eq!(threads.rows.lock().unwrap().replays, first);
    assert_eq!(threads.rows.lock().unwrap().followed(), 8);
    for (controls, _) in &open {
        controls.scheduled.store(false, Ordering::SeqCst);
    }
    thread_rows(&threads).unwrap();
    assert_eq!(threads.rows.lock().unwrap().followed(), 0);
}

#[tokio::test]
async fn a_running_row_matches_a_fresh_start_after_every_event() {
    let (home, deps, threads) = test_threads().await;
    let (controls, mut thread) = running(&deps, &threads).await;
    let id = thread.meta().id.clone();
    let queued = |worker: &str| ThreadEvent::WorkerQueued {
        retry_of: None,
        routing_reason: None,
        worker: worker.into(),
        role: Role::Builder,
        provider: "fake".into(),
        title: Some("Build".into()),
        group: None,
    };
    let end = || ThreadEvent::TurnEnded {
        stop_reason: "end_turn".into(),
    };
    let card = ThreadEvent::Card {
        plan_revision: None,
        id: "card-question-1".into(),
        question: "Which one?".into(),
        options: vec!["A".into()],
        recommended: None,
        steps: vec![],
        approval: None,
        set: None,
    };
    let reply = ThreadEvent::AgentMessage {
        text: "It is done.".into(),
    };
    for event in [said("one"), tool(1), queued("w1"), card, reply, end()] {
        thread.append(event).unwrap();
        fresh(&threads, &id);
    }
    for event in [said("two"), tool(2), queued("w2"), tool(3)] {
        thread.append(event).unwrap();
        fresh(&threads, &id);
    }
    let row = fresh(&threads, &id).pop().unwrap();
    assert_eq!((row.status, row.questions), (ThreadStatus::Waiting, 1));
    assert_eq!(row.active_workers.unwrap().len(), 2);
    let answer = ThreadEvent::CardAnswer {
        id: "card-question-1".into(),
        answer: "A".into(),
        auto: false,
    };
    let finished = ThreadEvent::WorkerFinished {
        worker: "w1".into(),
        state: WorkerState::Done,
        report: String::new(),
        files: vec![],
    };
    for event in [answer, finished, end()] {
        thread.append(event).unwrap();
        fresh(&threads, &id);
    }
    controls.scheduled.store(false, Ordering::SeqCst);
    fresh(&threads, &id);
    controls.scheduled.store(true, Ordering::SeqCst);
    fresh(&threads, &id);

    // A line that cannot be read gives the same row as before, and so does the repaired ledger.
    let path = home.path().join("threads").join(&id).join("ledger.jsonl");
    let good = std::fs::read(&path).unwrap();
    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap();
    file.write_all(b"{\"seq\":").unwrap();
    fresh(&threads, &id);
    file.write_all(b"\n").unwrap();
    let broken = fresh(&threads, &id).pop().unwrap();
    assert_eq!(broken.last_activity, broken.meta.created_at);
    std::fs::write(&path, &good).unwrap();
    let repaired = fresh(&threads, &id).pop().unwrap();
    assert_ne!(repaired.last_activity, repaired.meta.created_at);
}
