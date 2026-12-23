use super::*;

#[test]
fn folds_tool_updates_and_joins_card_answers() {
    let meta = meta();
    let entries = vec![
        entry(
            1,
            ThreadEvent::UserMessage {
                text: "hi".into(),
                attachments: Vec::new(),
            },
        ),
        entry(
            2,
            ThreadEvent::ToolCall {
                id: "c1".into(),
                title: "Read file".into(),
                kind: "read".into(),
                status: "pending".into(),
                diffs: Vec::new(),
            },
        ),
        entry(
            3,
            ThreadEvent::ToolCallUpdate {
                id: "c1".into(),
                status: Some("completed".into()),
                title: None,
                diffs: Vec::new(),
            },
        ),
        entry(
            4,
            ThreadEvent::Card {
                plan_revision: None,
                id: "k1".into(),
                question: "Merge?".into(),
                options: vec!["Allow".into(), "Refuse".into()],
                recommended: None,
                steps: Vec::new(),
                approval: None,
            },
        ),
        entry(
            5,
            ThreadEvent::CardAnswer {
                id: "k1".into(),
                answer: "Refuse".into(),
                auto: false,
            },
        ),
        entry(
            6,
            ThreadEvent::Usage {
                input_tokens: 10,
                output_tokens: 2,
            },
        ),
        entry(
            7,
            ThreadEvent::Usage {
                input_tokens: 5,
                output_tokens: 1,
            },
        ),
    ];
    let view = thread_view(meta, &entries, RunState::default(), false);
    assert_eq!(view.items.len(), 3);
    assert_eq!(
        view.items[1],
        ThreadItem::Activity {
            summary: "read 1 file".into(),
            steps: vec![ThreadItem::Tool {
                id: "c1".into(),
                title: "Read file".into(),
                kind: "read".into(),
                status: "completed".into(),
                diffs: Vec::new()
            }],
        }
    );
    assert!(
        matches!(&view.items[2], ThreadItem::Card { answer: Some(answer), .. } if answer == "Refuse")
    );
    assert_eq!((view.input_tokens, view.output_tokens), (15, 3));
}

#[test]
fn folds_steps_between_messages_into_one_activity_line() {
    let meta = meta();
    let tool = |id: &str, kind: &str| ThreadEvent::ToolCall {
        id: id.into(),
        title: format!("{kind} {id}"),
        kind: kind.into(),
        status: "completed".into(),
        diffs: Vec::new(),
    };
    let gate = |decision| ThreadEvent::Gate {
        rule: "edit".into(),
        subject: "Edit a.rs".into(),
        decision,
        reason: "because".into(),
    };
    let events = vec![
        ThreadEvent::UserMessage {
            text: "go".into(),
            attachments: Vec::new(),
        },
        ThreadEvent::Plan {
            plan_revision: None,
            entries: vec!["one".into()],
            statuses: Vec::new(),
        },
        ThreadEvent::AgentThought { text: "hm".into() },
        tool("r1", "read"),
        tool("r2", "read"),
        ThreadEvent::ToolUse {
            tool: "begin_stage".into(),
            arguments: "{}".into(),
            result: "begun".into(),
        },
        gate(Decision::Allowed),
        tool("e1", "edit"),
        tool("x1", "execute"),
        gate(Decision::Refused),
        tool("x2", "execute"),
        ThreadEvent::Subagent {
            id: "a1".into(),
            title: "Map the layout".into(),
        },
        ThreadEvent::ToolCallUpdate {
            id: "a1".into(),
            status: Some("completed".into()),
            title: None,
            diffs: Vec::new(),
        },
        ThreadEvent::Plan {
            plan_revision: None,
            entries: vec!["one".into(), "two".into()],
            statuses: vec!["completed".into()],
        },
        ThreadEvent::AgentMessage {
            text: "done".into(),
        },
    ];
    let entries: Vec<LedgerEntry> = events
        .into_iter()
        .enumerate()
        .map(|(index, event)| entry(index as u64 + 1, event))
        .collect();
    let view = thread_view(meta, &entries, RunState::default(), false);
    let shape: Vec<String> = view
        .items
        .iter()
        .map(|item| match item {
            ThreadItem::User { .. } => "user".to_owned(),
            ThreadItem::Agent { .. } => "agent".to_owned(),
            ThreadItem::Gate { decision, .. } => format!("gate {decision:?}"),
            ThreadItem::Activity { summary, steps } => {
                format!("{summary} ({} steps)", steps.len())
            }
            other => format!("{other:?}"),
        })
        .collect();
    assert_eq!(
        shape,
        [
            "user",
            "read 2 files · 1 edit · ran 1 command · begin_stage · thought (7 steps)",
            "gate Refused",
            "ran 1 command · 1 other step (2 steps)",
            "agent",
        ]
    );
    let plan: Vec<(&str, StepStatus)> = view
        .plan
        .iter()
        .map(|step| (step.text.as_str(), step.status))
        .collect();
    assert_eq!(
        plan,
        [("one", StepStatus::Completed), ("two", StepStatus::Pending)]
    );
    assert_eq!(view.subagents.len(), 1);
    assert_eq!(view.subagents[0].status, SubagentStatus::Completed);
}

#[test]
fn a_finished_task_list_clears_when_the_user_starts_something_new() {
    let meta = meta();
    let plan = |statuses: &[&str]| ThreadEvent::Plan {
        plan_revision: None,
        entries: vec!["one".into(), "two".into()],
        statuses: statuses.iter().map(|s| (*s).to_owned()).collect(),
    };
    let user = || ThreadEvent::UserMessage {
        text: "next".into(),
        attachments: Vec::new(),
    };
    let entries = |events: Vec<ThreadEvent>| -> Vec<LedgerEntry> {
        (1..)
            .zip(events)
            .map(|(seq, event)| entry(seq, event))
            .collect()
    };
    let open = entries(vec![plan(&["completed", "in_progress"]), user()]);
    let view = thread_view(meta.clone(), &open, RunState::default(), false);
    assert_eq!(view.plan.len(), 2, "an unfinished list stays");

    let done = entries(vec![plan(&["completed", "completed"]), user()]);
    let view = thread_view(meta.clone(), &done, RunState::default(), false);
    assert!(view.plan.is_empty(), "a finished list gives way");

    let shown = entries(vec![plan(&["completed", "completed"])]);
    let view = thread_view(meta, &shown, RunState::default(), false);
    assert_eq!(
        view.plan.len(),
        2,
        "a finished list shows until the next message"
    );
}
