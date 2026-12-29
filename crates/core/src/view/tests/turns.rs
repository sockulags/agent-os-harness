use super::*;

#[test]
fn folds_a_finished_turn_under_one_line_above_its_last_message() {
    let meta = meta();
    let harness = |name: &str| ThreadEvent::ToolUse {
        tool: name.into(),
        arguments: "{}".into(),
        result: "ok".into(),
    };
    let events = vec![
        ThreadEvent::UserMessage {
            text: "go".into(),
            attachments: Vec::new(),
        },
        ThreadEvent::AgentThought { text: "hm".into() },
        harness("delegate"),
        harness("delegate"),
        harness("wait_workers"),
        ThreadEvent::AgentMessage {
            text: "workers are on it".into(),
        },
        tool("r1", "read"),
        ThreadEvent::Gate {
            rule: "edit".into(),
            subject: "Edit a.rs".into(),
            decision: Decision::Refused,
            reason: "not begun".into(),
        },
        ThreadEvent::Error {
            message: "worker failed".into(),
        },
        ThreadEvent::AgentMessage {
            text: "done".into(),
        },
        ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        },
        ThreadEvent::UserMessage {
            text: "more".into(),
            attachments: Vec::new(),
        },
        tool("x1", "execute"),
    ];
    let entries = entries(events);
    let view = thread_view(meta, &entries, RunState::default(), false);
    let shape: Vec<String> = view
        .items
        .iter()
        .map(|item| match item {
            ThreadItem::User { text, .. } => format!("user {text}"),
            ThreadItem::Agent { text, .. } => format!("agent {text}"),
            ThreadItem::Turn { summary, items, .. } => {
                format!("turn {summary} ({})", items.len())
            }
            ThreadItem::Activity { summary, .. } => format!("activity {summary}"),
            ThreadItem::Error { .. } => "error".to_owned(),
            other => format!("{other:?}"),
        })
        .collect();
    assert_eq!(
        shape,
        [
            "user go",
            "turn read 1 file · started 2 workers · 1 step not allowed (4)",
            "error",
            "agent done",
            "TurnEnded { stop_reason: \"end_turn\" }",
            "user more",
            "activity ran 1 command",
        ]
    );
}

#[test]
fn spec_68_media_joins_its_message_and_a_turns_diffs_join_its_last_message() {
    use harness_contracts::{MediaFile, MediaGroup, MediaKind};
    let meta = meta();
    let shot = MediaFile {
        path: "C:/shots/a.png".into(),
        kind: MediaKind::Image,
        bytes: 3,
        shape: None,
    };
    let change = |added, patch: &str| FileDiff {
        path: "src/a.ts".into(),
        added,
        removed: 1,
        patch: patch.into(),
    };
    let events = vec![
        ThreadEvent::UserMessage {
            text: "look".into(),
            attachments: vec![shot.clone()],
        },
        ThreadEvent::ToolCall {
            id: "e1".into(),
            title: "Edit src/a.ts".into(),
            kind: "edit".into(),
            status: "pending".into(),
            diffs: Vec::new(),
        },
        ThreadEvent::ToolCallUpdate {
            id: "e1".into(),
            status: Some("completed".into()),
            title: None,
            diffs: vec![change(2, "+one")],
        },
        ThreadEvent::AgentMessage {
            text: "first".into(),
        },
        ThreadEvent::ToolCall {
            id: "e2".into(),
            title: "Edit src/a.ts".into(),
            kind: "edit".into(),
            status: "completed".into(),
            diffs: vec![change(1, "+two")],
        },
        ThreadEvent::AgentMessage {
            text: "see shots".into(),
        },
        ThreadEvent::Media {
            groups: vec![MediaGroup {
                folder: Some("C:/shots".into()),
                files: vec![shot.clone()],
                total: 1,
            }],
        },
        ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        },
    ];
    let entries = entries(events);
    let view = thread_view(meta, &entries, RunState::default(), false);
    let ThreadItem::User { attachments, .. } = &view.items[0] else {
        panic!("a user message first");
    };
    assert_eq!(attachments, &[shot]);
    let reply = view
        .items
        .iter()
        .find_map(|item| match item {
            ThreadItem::Agent {
                text, media, diffs, ..
            } => Some((text, media, diffs)),
            _ => None,
        })
        .expect("the turn's last message stays in view");
    assert_eq!(reply.0, "see shots");
    assert_eq!(reply.1.len(), 1);
    assert_eq!(
        reply.2,
        &[FileDiff {
            path: "src/a.ts".into(),
            added: 3,
            removed: 2,
            patch: "+one\n+two".into(),
        }]
    );
}

#[test]
fn spec_101_a_comparison_keeps_its_pictures_in_the_fold_and_after_they_were_shown() {
    use harness_contracts::{MediaFile, MediaGroup, MediaKind};
    let shown = || ThreadEvent::Media {
        groups: vec![MediaGroup {
            folder: None,
            files: vec![MediaFile {
                path: "/shots/a.png".into(),
                kind: MediaKind::Image,
                bytes: 3,
                shape: None,
            }],
            total: 1,
        }],
    };
    let said = |text: &str| ThreadEvent::AgentMessage { text: text.into() };
    let mut events = vec![
        ThreadEvent::UserMessage {
            text: "compare".into(),
            attachments: Vec::new(),
        },
        said("a.png"),
        shown(),
        said("```difference\n{}\n```"),
        shown(),
        said("Done."),
    ];
    let compared = |items: &[ThreadItem]| {
        items.iter().any(|item| match item {
            ThreadItem::Agent { text, media, .. } => {
                text.contains("difference") && media.len() == 1
            }
            _ => false,
        })
    };
    let running = thread_view(meta(), &entries(events.clone()), RunState::default(), true);
    assert!(compared(&running.items));
    events.push(ThreadEvent::TurnEnded {
        stop_reason: "end_turn".into(),
    });
    let ended = thread_view(meta(), &entries(events), RunState::default(), false);
    assert!(ended.items.iter().any(|item| match item {
        ThreadItem::Turn { items, .. } => compared(items),
        _ => false,
    }));
}

#[test]
fn spec_69_an_unfinished_turn_names_its_step_and_start() {
    let meta = meta();
    let mut entries = vec![
        entry(
            1,
            ThreadEvent::UserMessage {
                text: "test it".into(),
                attachments: Vec::new(),
            },
        ),
        entry(
            2,
            ThreadEvent::ToolCall {
                id: "c1".into(),
                title: "cargo test".into(),
                kind: "execute".into(),
                status: "in_progress".into(),
                diffs: Vec::new(),
            },
        ),
    ];
    let view = thread_view(meta.clone(), &entries, RunState::default(), true);
    assert_eq!(view.now.as_deref(), Some("cargo test"));
    assert_eq!(
        view.turn_started_at.as_deref(),
        Some("2026-12-08T00:00:00.000Z")
    );
    entries.push(entry(
        3,
        ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        },
    ));
    entries.push(entry(
        4,
        ThreadEvent::Card {
            plan_revision: None,
            id: "q".into(),
            question: "Which form?".into(),
            options: Vec::new(),
            recommended: None,
            steps: Vec::new(),
            approval: None,
            set: None,
        },
    ));
    entries.push(entry(
        5,
        ThreadEvent::CardAnswer {
            id: "q".into(),
            answer: crate::session::DISMISSED.into(),
            auto: false,
        },
    ));
    let view = thread_view(meta, &entries, RunState::default(), false);
    assert_eq!((view.now, view.turn_started_at), (None, None));
    assert!(view.items.iter().any(|item| matches!(
        item,
        ThreadItem::Card {
            dismissed: true,
            ..
        }
    )));
}

#[test]
fn spec_70_a_folded_turn_says_how_long_it_ran_and_what_it_spent() {
    let at = |seq: u64, time: &str, event: ThreadEvent| LedgerEntry {
        at: time.into(),
        ..entry(seq, event)
    };
    let entries = vec![
        at(
            1,
            "2026-12-10T10:00:00.000Z",
            ThreadEvent::UserMessage {
                text: "go".into(),
                attachments: Vec::new(),
            },
        ),
        at(
            2,
            "2026-12-10T10:00:30.000Z",
            ThreadEvent::AgentThought { text: "hm".into() },
        ),
        at(
            3,
            "2026-12-10T10:01:00.000Z",
            ThreadEvent::Usage {
                input_tokens: 100,
                output_tokens: 20,
            },
        ),
        at(
            4,
            "2026-12-10T10:02:14.000Z",
            ThreadEvent::AgentMessage {
                text: "done".into(),
            },
        ),
        at(
            5,
            "2026-12-10T10:02:14.500Z",
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ),
    ];
    let meta = meta();
    let view = thread_view(meta, &entries, RunState::default(), false);
    let turn = view
        .items
        .iter()
        .find_map(|item| match item {
            ThreadItem::Turn {
                seconds,
                input_tokens,
                output_tokens,
                ..
            } => Some((*seconds, *input_tokens, *output_tokens)),
            _ => None,
        })
        .unwrap();
    assert_eq!(turn, (Some(134), 100, 20));
}
