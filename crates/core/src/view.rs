//! Builds the thread view from the ledger, so the UI renders and never works state out itself.

use harness_contracts::{LedgerEntry, RunState, ThreadEvent, ThreadItem, ThreadMeta, ThreadView};

pub fn thread_view(
    meta: ThreadMeta,
    entries: &[LedgerEntry],
    run: RunState,
    turn_running: bool,
) -> ThreadView {
    let mut items: Vec<ThreadItem> = Vec::new();
    let mut input_tokens = 0;
    let mut output_tokens = 0;
    for entry in entries {
        // Workers get their own rows in a later unit; their sessions stay out of the main view.
        if entry.worker.is_some() {
            continue;
        }
        let item = match entry.event.clone() {
            ThreadEvent::UserMessage { text } => ThreadItem::User { text },
            ThreadEvent::AgentMessage { text } => ThreadItem::Agent { text },
            ThreadEvent::AgentThought { text } => ThreadItem::Thought { text },
            ThreadEvent::ToolCall {
                id,
                title,
                kind,
                status,
            } => ThreadItem::Tool {
                id,
                title,
                kind,
                status,
            },
            ThreadEvent::ToolCallUpdate { id, status, title } => {
                let earlier = items.iter_mut().rev().find_map(|item| match item {
                    ThreadItem::Tool {
                        id: known,
                        title: known_title,
                        status: known_status,
                        ..
                    } if *known == id => Some((known_title, known_status)),
                    _ => None,
                });
                match earlier {
                    Some((known_title, known_status)) => {
                        if let Some(title) = title {
                            *known_title = title;
                        }
                        if let Some(status) = status {
                            *known_status = status;
                        }
                        continue;
                    }
                    None => ThreadItem::Tool {
                        id,
                        title: title.unwrap_or_default(),
                        kind: String::new(),
                        status: status.unwrap_or_default(),
                    },
                }
            }
            ThreadEvent::Plan { entries } => ThreadItem::Plan { entries },
            ThreadEvent::Gate {
                rule,
                subject,
                decision,
                reason,
            } => ThreadItem::Gate {
                rule,
                subject,
                decision,
                reason,
            },
            ThreadEvent::ToolUse {
                tool,
                arguments,
                result,
            } => ThreadItem::HarnessTool {
                tool,
                arguments,
                result,
            },
            ThreadEvent::StageBegun {
                run,
                journey,
                stage,
            } => ThreadItem::Stage {
                run,
                journey,
                stage,
            },
            ThreadEvent::RunEnded { run } => ThreadItem::RunEnded { run },
            ThreadEvent::Card {
                id,
                question,
                options,
            } => ThreadItem::Card {
                id,
                question,
                options,
                answer: None,
            },
            ThreadEvent::CardAnswer { id, answer } => {
                for item in items.iter_mut() {
                    if let ThreadItem::Card {
                        id: known,
                        answer: slot,
                        ..
                    } = item
                        && *known == id
                    {
                        *slot = Some(answer.clone());
                    }
                }
                continue;
            }
            ThreadEvent::TurnEnded { stop_reason } => ThreadItem::TurnEnded { stop_reason },
            ThreadEvent::Usage {
                input_tokens: input,
                output_tokens: output,
            } => {
                input_tokens += input;
                output_tokens += output;
                continue;
            }
            ThreadEvent::Error { message } => ThreadItem::Error { message },
            ThreadEvent::SessionStarted { .. }
            | ThreadEvent::WorkerStarted { .. }
            | ThreadEvent::WorkerFinished { .. } => continue,
        };
        items.push(item);
    }
    ThreadView {
        meta,
        items,
        run,
        turn_running,
        input_tokens,
        output_tokens,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(seq: u64, event: ThreadEvent) -> LedgerEntry {
        LedgerEntry {
            seq,
            at: "2026-12-08T00:00:00.000Z".into(),
            worker: None,
            event,
        }
    }

    #[test]
    fn folds_tool_updates_and_joins_card_answers() {
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
        };
        let entries = vec![
            entry(1, ThreadEvent::UserMessage { text: "hi".into() }),
            entry(
                2,
                ThreadEvent::ToolCall {
                    id: "c1".into(),
                    title: "Read file".into(),
                    kind: "read".into(),
                    status: "pending".into(),
                },
            ),
            entry(
                3,
                ThreadEvent::ToolCallUpdate {
                    id: "c1".into(),
                    status: Some("completed".into()),
                    title: None,
                },
            ),
            entry(
                4,
                ThreadEvent::Card {
                    id: "k1".into(),
                    question: "Merge?".into(),
                    options: vec!["Allow".into(), "Refuse".into()],
                },
            ),
            entry(
                5,
                ThreadEvent::CardAnswer {
                    id: "k1".into(),
                    answer: "Refuse".into(),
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
            ThreadItem::Tool {
                id: "c1".into(),
                title: "Read file".into(),
                kind: "read".into(),
                status: "completed".into(),
            }
        );
        assert!(
            matches!(&view.items[2], ThreadItem::Card { answer: Some(answer), .. } if answer == "Refuse")
        );
        assert_eq!((view.input_tokens, view.output_tokens), (15, 3));
    }
}
