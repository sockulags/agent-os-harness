mod messages;
mod steps;
mod turns;
use super::*;

fn entry(seq: u64, event: ThreadEvent) -> LedgerEntry {
    LedgerEntry {
        seq,
        at: "2026-12-08T00:00:00.000Z".into(),
        worker: None,
        event,
    }
}

fn meta() -> ThreadMeta {
    ThreadMeta {
        id: "t1".into(),
        title: "t".into(),
        provider: "fake".into(),
        project: None,
        created_at: "2026-12-08T00:00:00.000Z".into(),
        ..ThreadMeta::default()
    }
}

fn said(text: &str) -> ThreadEvent {
    ThreadEvent::UserMessage {
        text: text.into(),
        attachments: Vec::new(),
    }
}

#[test]
fn spec_71_a_turn_harness_left_unfinished_is_interrupted() {
    let view = |entries: &[LedgerEntry], running| {
        thread_view(meta(), entries, RunState::default(), running).interrupted
    };
    let mut entries = vec![entry(1, said("fix it"))];
    assert!(view(&entries, false));
    assert!(!view(&entries, true), "a running turn is not interrupted");
    entries.push(entry(
        2,
        ThreadEvent::Error {
            message: "boom".into(),
        },
    ));
    assert!(!view(&entries, false), "an error offers Try again instead");

    let mut entries = vec![
        entry(1, said("fix it")),
        entry(
            2,
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ),
    ];
    assert!(!view(&entries, false));
    entries.push(entry(
        3,
        ThreadEvent::WorkerFinished {
            worker: "w1".into(),
            state: WorkerState::Stopped,
            report: crate::session::ORPHAN_REPORT.into(),
            files: Vec::new(),
        },
    ));
    assert!(view(&entries, false), "workers Harness closed count too");
    entries.push(entry(4, said("go on")));
    entries.push(entry(
        5,
        ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        },
    ));
    assert!(!view(&entries, false));
}

#[test]
fn repeated_failures_are_local_to_an_actor_and_clear_on_progress() {
    let tool = |id: &str, status: &str| ThreadEvent::ToolCall {
        id: id.into(),
        title: "Check forms".into(),
        kind: "execute".into(),
        status: status.into(),
        diffs: vec![],
    };
    let mut events = vec![
        entry(1, said("go")),
        entry(2, tool("a", "failed")),
        entry(3, tool("b", "pending")),
        entry(
            4,
            ThreadEvent::ToolCallUpdate {
                id: "b".into(),
                status: Some("failed".into()),
                title: None,
                diffs: vec![],
            },
        ),
    ];
    let check = |entries: &[LedgerEntry], threshold| {
        let mut view = thread_view(meta(), entries, RunState::default(), true);
        mark_repeated_failures(&mut view, threshold);
        view.repeated_failure
    };
    assert_eq!(check(&events, 2).unwrap().count, 2);
    assert!(check(&events, 0).is_none());
    assert!(check(&events, 3).is_none());
    assert!(check(&[], 2).is_none());
    events.push(entry(5, tool("c", "completed")));
    assert!(check(&events, 2).is_none());
    events.push(entry(6, tool("d", "failed")));
    assert!(check(&events, 2).is_none());
    let mut view = thread_view(meta(), &events, RunState::default(), true);
    let mut worker = Worker::new("w2".into(), Role::Builder, "fake".into()).row;
    worker.state = WorkerState::Running;
    worker.items = thread_view(meta(), &events[..4], RunState::default(), true).items;
    view.workers.push(worker);
    mark_repeated_failures(&mut view, 2);
    assert_eq!(view.repeated_failure.unwrap().worker.as_deref(), Some("w2"));
}

#[test]
fn spec_71_a_running_thread_with_nothing_new_for_a_while_seems_stuck() {
    let at = |seq, time: &str, event| LedgerEntry {
        seq,
        at: time.into(),
        worker: None,
        event,
    };
    let entries = vec![at(1, "2026-12-08T10:00:00.000Z", said("fix it"))];
    let ten = crate::clock::parse_utc_millis("2026-12-08T10:10:00.000Z").unwrap();
    let mut view = thread_view(meta(), &entries, RunState::default(), true);
    mark_stalled(&mut view, ten - 1, 10);
    assert!(!view.stalled);
    mark_stalled(&mut view, ten, 10);
    assert!(view.stalled);
    mark_stalled(&mut view, ten, 0);
    assert!(!view.stalled, "0 turns it off");

    let mut idle = thread_view(meta(), &entries, RunState::default(), false);
    mark_stalled(&mut idle, ten, 10);
    assert!(!idle.stalled, "a thread that does not run is not stuck");

    let mut asking = entries.clone();
    asking.push(at(
        2,
        "2026-12-08T10:00:01.000Z",
        ThreadEvent::Card {
            plan_revision: None,
            id: "c".into(),
            question: "Which?".into(),
            options: vec!["a".into(), "b".into()],
            recommended: Some("a".into()),
            steps: Vec::new(),
            approval: None,
        },
    ));
    let mut view = thread_view(meta(), &asking, RunState::default(), true);
    mark_stalled(&mut view, ten + 60_000, 10);
    assert!(!view.stalled, "a question waits for the user");
    let card = view
        .items
        .iter()
        .find_map(|item| match item {
            ThreadItem::Card {
                at, recommended, ..
            } => Some((at.clone(), recommended.clone())),
            ThreadItem::Activity { steps, .. } => steps.iter().find_map(|step| match step {
                ThreadItem::Card {
                    at, recommended, ..
                } => Some((at.clone(), recommended.clone())),
                _ => None,
            }),
            _ => None,
        })
        .unwrap();
    assert_eq!(
        card,
        ("2026-12-08T10:00:01.000Z".to_owned(), Some("a".to_owned()))
    );
}

#[test]
fn interrupted_proposal_hides_only_the_superseded_open_card() {
    let plan = |revision| ThreadEvent::Plan {
        plan_revision: Some(revision),
        entries: vec!["Build".into()],
        statuses: vec![],
    };
    let card = |id: &str, plan_revision: Option<u64>| ThreadEvent::Card {
        id: id.into(),
        question: id.into(),
        options: vec![],
        recommended: None,
        plan_revision,
        steps: if plan_revision.is_some() {
            vec!["Build".into()]
        } else {
            vec![]
        },
        approval: None,
    };
    let mut entries = vec![
        entry(1, card("ordinary", None)),
        entry(2, plan(1)),
        entry(3, card("old", Some(1))),
        entry(
            4,
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ),
    ];
    let open = |entries: &[LedgerEntry], revision| {
        let run = RunState {
            plan_revision: revision,
            ..Default::default()
        };
        thread_view(meta(), entries, run, false)
            .items
            .into_iter()
            .filter_map(|item| match item {
                ThreadItem::Card {
                    id, answer: None, ..
                } => Some(id),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(open(&entries, 1), ["ordinary", "old"]);
    entries.push(entry(5, plan(2)));
    assert_eq!(open(&entries, 1), ["ordinary"]);
    let row = crate::sidebar::row(meta(), &entries, 1, false, "");
    let decisions = row.decisions.unwrap();
    assert_eq!(decisions.len(), 1);
    assert_eq!(decisions[0].id, "ordinary");
    entries.push(entry(6, card("current", Some(2))));
    assert_eq!(open(&entries, 2), ["ordinary", "current"]);
    assert_eq!(open(&entries, 3), ["ordinary"]);
    let row = crate::sidebar::row(meta(), &entries, 3, false, "");
    let decisions = row.decisions.unwrap();
    assert_eq!(decisions.len(), 1);
    assert_eq!(decisions[0].id, "ordinary");
}

#[test]
fn gives_each_worker_a_row_and_its_own_transcript() {
    let meta = meta();
    let tagged = |seq, worker: &str, event| LedgerEntry {
        worker: Some(worker.into()),
        ..entry(seq, event)
    };
    let entries = vec![
        entry(
            1,
            ThreadEvent::UserMessage {
                text: "build it".into(),
                attachments: Vec::new(),
            },
        ),
        entry(
            2,
            ThreadEvent::WorkerQueued {
                retry_of: None,
                routing_reason: Some("Project role".into()),
                worker: "w1".into(),
                role: Role::Builder,
                provider: "codex".into(),
                title: Some("Fix the form".into()),
                group: None,
            },
        ),
        tagged(
            3,
            "w1",
            ThreadEvent::WorkerStarted {
                worker: "w1".into(),
                role: Role::Builder,
                provider: "codex".into(),
                model: Some("strong".into()),
                model_set: true,
            },
        ),
        tagged(
            4,
            "w1",
            ThreadEvent::AgentMessage {
                text: "done".into(),
            },
        ),
        tagged(
            5,
            "w1",
            ThreadEvent::Usage {
                input_tokens: 7,
                output_tokens: 3,
            },
        ),
        entry(
            6,
            ThreadEvent::WorkerFinished {
                worker: "w1".into(),
                state: WorkerState::Done,
                report: "done".into(),
                files: vec!["src/a.rs".into()],
            },
        ),
        entry(
            7,
            ThreadEvent::WorkerQueued {
                retry_of: None,
                routing_reason: None,
                worker: "w2".into(),
                role: Role::Reviewer,
                provider: "claude".into(),
                title: None,
                group: None,
            },
        ),
    ];
    let view = thread_view(meta, &entries, RunState::default(), false);
    assert_eq!(
        view.items,
        vec![ThreadItem::User {
            text: "build it".into(),
            attachments: Vec::new(),
            at: "2026-12-08T00:00:00.000Z".into(),
            steered: false,
        }]
    );
    assert_eq!(view.workers.len(), 2);
    let builder = &view.workers[0];
    assert_eq!(builder.state, WorkerState::Done);
    assert_eq!(builder.title.as_deref(), Some("Fix the form"));
    assert_eq!(builder.model.as_deref(), Some("strong"));
    assert_eq!(builder.files, vec!["src/a.rs".to_string()]);
    assert_eq!(
        builder.items,
        vec![ThreadItem::Agent {
            text: "done".into(),
            at: "2026-12-08T00:00:00.000Z".into(),
            media: Vec::new(),
            diffs: Vec::new()
        }]
    );
    assert_eq!((builder.input_tokens, builder.output_tokens), (7, 3));
    assert_eq!((view.input_tokens, view.output_tokens), (0, 0));
    let reviewer = &view.workers[1];
    assert_eq!(
        (reviewer.role, reviewer.state),
        (Role::Reviewer, WorkerState::Queued)
    );
    assert_eq!(
        (reviewer.title.clone(), reviewer.group.clone()),
        (None, None)
    );
}
