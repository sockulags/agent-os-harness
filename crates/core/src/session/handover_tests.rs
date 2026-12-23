use super::review::review_target;
use super::*;

#[test]
fn reviewer_scope_excludes_deferred_features_but_keeps_general_acceptance() {
    let goal = "All ten features work";
    let target = review_target(
        goal,
        "base",
        "Independent review of U61 only. Check 664d46f..01d7cbc.",
    );
    assert!(target.contains("U61 only"));
    assert!(target.contains("664d46f..01d7cbc"));
    assert!(!target.contains(goal));
    assert!(review_target(goal, "base", "Independent review of the project").contains(goal));
}

fn entry(seq: u64, event: ThreadEvent) -> LedgerEntry {
    LedgerEntry {
        seq,
        at: String::new(),
        worker: None,
        event,
    }
}

fn thread(messages: usize) -> Vec<LedgerEntry> {
    (0..messages)
        .map(|index| {
            let text = format!("message {index} {}", "x".repeat(80));
            let event = if index % 2 == 0 {
                ThreadEvent::UserMessage {
                    text,
                    attachments: Vec::new(),
                }
            } else {
                ThreadEvent::AgentMessage { text }
            };
            entry(index as u64 + 1, event)
        })
        .collect()
}

#[test]
fn spec_73_the_first_message_and_the_latest_fit_and_the_rest_is_named() {
    let text = handover(&thread(40), 0, "claude", 30, 1_000, "Take over.");
    assert!(text.contains("#1 User: message 0"));
    assert!(!text.contains("gate_status") && !text.contains("Lucas"));
    assert!(text.contains("#40 Main agent (claude): message 39"));
    assert!(text.contains("are left out here; read_thread gives them."));
    assert!(!text.contains("#20 "));
    // Everything fits in a large budget, and nothing is said to be left out.
    let all = handover(&thread(6), 0, "claude", 30, 100_000, "Take over.");
    assert!(all.contains("#2 Main agent (claude)") && !all.contains("left out"));
    // The message count still caps it.
    let few = handover(&thread(10), 0, "claude", 3, 100_000, "Take over.");
    assert!(few.contains("#8 ") && !few.contains("#7 "));
}

#[test]
fn spec_73_a_long_message_is_cut_with_a_pointer() {
    let long = vec![entry(
        1,
        ThreadEvent::UserMessage {
            text: "y".repeat(5_000),
            attachments: Vec::new(),
        },
    )];
    let text = handover(&long, 0, "codex", 30, 2_000, "Take over.");
    assert!(text.contains("(cut; read_thread with from 1 gives all of it)"));
}

#[test]
fn spec_73_messages_name_who_wrote_them_across_a_hand_over() {
    let entries = vec![
        entry(
            1,
            ThreadEvent::AgentMessage {
                text: "from claude".into(),
            },
        ),
        entry(
            2,
            ThreadEvent::MainAgentChanged {
                from: "claude".into(),
                to: "codex".into(),
            },
        ),
        entry(
            3,
            ThreadEvent::AgentMessage {
                text: "from codex".into(),
            },
        ),
        entry(
            4,
            ThreadEvent::Steered {
                text: "also this".into(),
                attachments: Vec::new(),
            },
        ),
    ];
    let messages: Vec<String> = thread_messages(&entries, "codex")
        .into_iter()
        .map(|(_, text)| text)
        .collect();
    assert_eq!(
        messages,
        vec![
            "Main agent (claude): from claude",
            "Main agent (codex): from codex",
            "User (during the turn): also this",
        ]
    );
}

#[test]
fn spec_73_the_context_counts_from_the_latest_fresh_session() {
    let full = vec![entry(1, ThreadEvent::Context { used: 9, size: 10 })];
    assert_eq!(context_now(&full), Some((9, 10)));
    let mut fresh = full.clone();
    fresh.push(entry(
        2,
        ThreadEvent::Compacted {
            provider: "claude".into(),
            auto: true,
        },
    ));
    assert_eq!(context_now(&fresh), None);
}
