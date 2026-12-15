use super::*;
use harness_contracts::RunState;

fn message() -> ThreadEvent {
    ThreadEvent::UserMessage {
        text: "inspect".into(),
        attachments: vec![],
    }
}

fn end(reason: &str) -> ThreadEvent {
    ThreadEvent::TurnEnded {
        stop_reason: reason.into(),
    }
}

fn check(entries: &[LedgerEntry], running: bool, interrupted: bool, expected: ThreadStatus) {
    let row = row(meta("t"), entries, 0, running, "2099");
    let view = crate::view::thread_view(meta("t"), entries, RunState::default(), running);
    assert_eq!(view.interrupted, interrupted);
    assert_eq!(row.status, expected);
    assert_eq!(row.older, expected == ThreadStatus::Done);
}

#[test]
fn expired_approval_leaves_the_interrupted_turn_visible_until_it_finishes() {
    let mut entries = vec![
        at(1, T, message()),
        at(
            2,
            T,
            ThreadEvent::Card {
                id: "card-legacy".into(),
                question: "Allow?".into(),
                options: vec!["Allow".into(), "Refuse".into()],
                plan_revision: None,
                recommended: None,
                steps: vec![],
            },
        ),
    ];
    check(&entries, true, false, ThreadStatus::Waiting);
    check(&entries, false, true, ThreadStatus::Stuck);
    entries.push(at(
        3,
        T,
        ThreadEvent::CardAnswer {
            id: "card-legacy".into(),
            answer: crate::session::DISMISSED.into(),
            auto: true,
        },
    ));
    check(&entries, false, true, ThreadStatus::Stuck);
    let mut worker = at(4, T, end("end_turn"));
    worker.worker = Some("w1".into());
    entries.push(worker);
    check(&entries, false, true, ThreadStatus::Stuck);
    entries.push(at(5, T, message()));
    check(&entries, true, false, ThreadStatus::Running);
    entries.push(at(6, T, end("end_turn")));
    check(&entries, false, false, ThreadStatus::Done);
}

#[test]
fn normal_questions_errors_cancellation_and_orphan_workers_keep_their_own_states() {
    let start = at(1, T, message());
    check(
        &[start.clone(), at(2, T, card("pending"))],
        false,
        true,
        ThreadStatus::Waiting,
    );
    check(
        &[
            start.clone(),
            at(
                2,
                T,
                ThreadEvent::Error {
                    message: "error".into(),
                },
            ),
        ],
        false,
        false,
        ThreadStatus::Stuck,
    );
    check(
        &[start.clone(), at(2, T, end("cancelled"))],
        false,
        false,
        ThreadStatus::Done,
    );
    let mut entries = vec![
        start,
        at(2, T, end("end_turn")),
        at(
            3,
            T,
            ThreadEvent::WorkerFinished {
                worker: "w1".into(),
                state: WorkerState::Stopped,
                report: crate::session::ORPHAN_REPORT.into(),
                files: vec![],
            },
        ),
    ];
    check(&entries, false, true, ThreadStatus::Stuck);
    entries.push(at(4, T, message()));
    entries.push(at(5, T, end("end_turn")));
    check(&entries, false, false, ThreadStatus::Done);
}
