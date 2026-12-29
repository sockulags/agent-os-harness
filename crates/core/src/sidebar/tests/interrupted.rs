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
    assert_eq!(row.older, expected == ThreadStatus::Idle);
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
                approval: None,
                set: None,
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
    check(&entries, false, false, ThreadStatus::Idle);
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
        ThreadStatus::Idle,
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
    check(&entries, false, false, ThreadStatus::Idle);
}

fn queued(id: &str, group: Option<&str>, retry: Option<&str>) -> ThreadEvent {
    ThreadEvent::WorkerQueued {
        retry_of: retry.map(String::from),
        worker: id.into(),
        role: harness_contracts::Role::Reader,
        group: group.map(String::from),
        provider: "fake".into(),
        routing_reason: None,
        title: None,
    }
}

fn finished(id: &str, state: WorkerState) -> ThreadEvent {
    ThreadEvent::WorkerFinished {
        worker: id.into(),
        state,
        files: vec![],
        report: "report".into(),
    }
}

#[test]
fn task_and_sidebar_keep_unresolved_failures_but_release_superseded_ones() {
    use harness_contracts::StepStatus;
    let list = |status: &str, sibling: &str| ThreadEvent::TaskLinks {
        plan_revision: None,
        links: crate::graph::links(&serde_json::json!([
            {"id":"a","text":"First","status":status},
            {"id":"b","text":"Next","dependsOn":["a"]},
            {"id":"c","text":"Independent","status":sibling}
        ]))
        .unwrap(),
    };
    let mut entries = vec![
        at(1, T, message()),
        at(2, T, list("in_progress", "pending")),
        at(3, T, queued("w1", Some("a"), None)),
        at(4, T, finished("w1", WorkerState::Failed)),
        at(5, T, list("in_progress", "completed")),
        at(6, T, end("end_turn")),
    ];
    check(&entries, false, false, ThreadStatus::Stuck);
    check(&entries, true, false, ThreadStatus::Running);
    let view = crate::view::thread_view(meta("t"), &entries, RunState::default(), false);
    assert_eq!(view.plan[0].status, StepStatus::Failed);
    assert_eq!(view.plan[1].status, StepStatus::Blocked);
    let reclaim = |worker: &str| {
        let mut event = list("in_progress", "completed");
        if let ThreadEvent::TaskLinks { links, .. } = &mut event {
            links[0].take_over_from = Some(worker.into());
        }
        event
    };
    let mut takeover = entries.clone();
    takeover.push(at(7, T, reclaim("older")));
    check(&takeover, false, false, ThreadStatus::Stuck);
    takeover.push(at(8, T, reclaim("w1")));
    check(&takeover, false, false, ThreadStatus::Idle);
    let view = crate::view::thread_view(meta("t"), &takeover, RunState::default(), false);
    assert_eq!(view.plan[0].status, StepStatus::InProgress);
    assert_eq!(view.plan[1].status, StepStatus::Blocked);
    entries.push(at(7, T, list("completed", "completed")));
    entries.push(at(8, T, finished("w1", WorkerState::Failed)));
    check(&entries, false, false, ThreadStatus::Idle);
    let view = crate::view::thread_view(meta("t"), &entries, RunState::default(), false);
    assert_eq!(view.workers[0].previous_attempt, Some(true));
    assert_eq!(view.plan[0].status, StepStatus::Completed);
    assert_eq!(view.plan[1].status, StepStatus::Pending);
    assert!(view.graph.unwrap()[0].owner.is_none());
}

#[test]
fn a_status_update_cannot_release_an_active_worker_or_its_dependents() {
    let list = |status: &str| ThreadEvent::TaskLinks {
        plan_revision: None,
        links: crate::graph::links(&serde_json::json!([
            {"id":"a","text":"First","status":status},
            {"id":"b","text":"Next","dependsOn":["a"]}
        ]))
        .unwrap(),
    };
    let mut entries = vec![
        at(1, T, list("pending")),
        at(2, T, queued("w1", Some("a"), None)),
        at(3, T, list("completed")),
    ];
    let graph = crate::graph::project(&entries, 0).unwrap();
    assert_eq!(graph[0].status, "queued");
    assert_eq!(graph[1].waiting, ["a"]);
    entries.push(at(4, T, finished("w1", WorkerState::Failed)));
    entries.push(at(5, T, queued("w2", Some("a"), None)));
    entries.push(at(6, T, finished("w2", WorkerState::Done)));
    check(&entries, false, false, ThreadStatus::Idle);
    let view = crate::view::thread_view(meta("t"), &entries, RunState::default(), false);
    assert_eq!(view.workers[0].previous_attempt, Some(true));
    assert_eq!(view.workers[1].previous_attempt, None);
    assert!(view.graph.unwrap()[1].waiting.is_empty());
}

#[test]
fn latest_retry_and_helper_result_win_without_hiding_an_independent_failure() {
    let helper = |status: &str| ThreadEvent::ToolCallUpdate {
        id: "native".into(),
        status: Some(status.into()),
        title: None,
        diffs: vec![],
    };
    let mut entries = vec![
        at(1, T, message()),
        at(2, T, queued("w1", None, None)),
        at(
            3,
            T,
            ThreadEvent::Subagent {
                id: "native".into(),
                title: "Subtask".into(),
            },
        ),
        at(4, T, end("end_turn")),
        at(5, T, finished("w1", WorkerState::Failed)),
        at(6, T, queued("w2", None, Some("w1"))),
        at(7, T, finished("w2", WorkerState::Done)),
    ];
    check(&entries, false, false, ThreadStatus::Idle);
    entries.push(at(8, T, helper("failed")));
    check(&entries, false, false, ThreadStatus::Stuck);
    entries.push(at(9, T, helper("completed")));
    check(&entries, false, false, ThreadStatus::Idle);
    entries.push(at(10, T, finished("w3", WorkerState::Failed)));
    check(&entries, false, false, ThreadStatus::Stuck);
}

#[test]
fn retrying_an_orphan_clears_the_interruption_and_keeps_the_old_report() {
    let mut entries = vec![
        at(1, T, message()),
        at(2, T, queued("w1", None, None)),
        at(3, T, end("end_turn")),
        at(
            4,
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
    entries.push(at(5, T, queued("w2", None, Some("w1"))));
    entries.push(at(6, T, finished("w2", WorkerState::Done)));
    check(&entries, false, false, ThreadStatus::Idle);
    let view = crate::view::thread_view(meta("t"), &entries, RunState::default(), false);
    assert_eq!(
        view.workers[0].report.as_deref(),
        Some(crate::session::ORPHAN_REPORT)
    );
}

#[test]
fn work_after_the_last_turn_is_interrupted_until_it_ends() {
    let update = |status: &str| ThreadEvent::ToolCallUpdate {
        id: "task:b1".into(),
        status: Some(status.into()),
        title: None,
        diffs: vec![],
    };
    let task = ThreadEvent::Subagent {
        id: "task:b1".into(),
        title: "Run the tests".into(),
    };
    let mut entries = vec![
        at(1, T, message()),
        at(2, T, task),
        at(3, T, end("end_turn")),
    ];
    check(&entries, false, true, ThreadStatus::Stuck);
    // A later message does not end the command.
    entries.extend([at(4, T, message()), at(5, T, end("end_turn"))]);
    check(&entries, false, true, ThreadStatus::Stuck);
    entries.push(at(6, T, update("completed")));
    check(&entries, false, false, ThreadStatus::Idle);
    let text = "It passed.".into();
    entries.push(at(7, T, ThreadEvent::AgentMessage { text }));
    check(&entries, false, true, ThreadStatus::Stuck);
    entries.push(at(8, T, end("end_turn")));
    check(&entries, false, false, ThreadStatus::Idle);
}
