use super::*;

fn say(text: &str) -> ThreadEvent {
    ThreadEvent::AgentMessage { text: text.into() }
}

#[test]
fn old_streams_resume_across_progress_but_never_across_turns() {
    let events = [
        entry(1, say("Install")),
        entry(
            2,
            ThreadEvent::Context {
                used: 23,
                size: 100,
            },
        ),
        entry(3, say("ationen")),
        entry(
            4,
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ),
        entry(
            5,
            ThreadEvent::UserMessage {
                text: "more".into(),
                attachments: vec![],
            },
        ),
        entry(6, say("Next reply")),
    ];
    let view = thread_view(meta(), &events, RunState::default(), true);
    let answers: Vec<_> = view
        .items
        .iter()
        .filter_map(|row| match row {
            ThreadItem::Agent { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(answers, ["Installationen", "Next reply"]);
}

#[test]
fn show_an_answer_once_on_the_card_when_the_coordinator_receives_it() {
    let question = "The builder (w28) asks: Which branch?";
    let answer = "Yes, temporary only";
    let relay = crate::session::cards::relay(question, false, answer);
    let mut events = vec![
        entry(
            1,
            ThreadEvent::Card {
                id: "c".into(),
                question: question.into(),
                options: vec![],
                recommended: None,
                steps: vec![],
                plan_revision: None,
                approval: None,
                set: None,
            },
        ),
        entry(
            2,
            ThreadEvent::CardAnswer {
                id: "c".into(),
                answer: answer.into(),
                auto: false,
            },
        ),
    ];
    let mut waiting = thread_view(meta(), &events, RunState::default(), true);
    waiting.queued = vec![relay.clone(), "independent note".into()];
    answer_previews(&mut waiting);
    assert_eq!(
        waiting.queued,
        ["Answer queued for the main agent", "independent note"]
    );
    events.push(entry(
        3,
        ThreadEvent::Steered {
            text: relay.clone(),
            attachments: vec![],
        },
    ));
    events.push(entry(4, say("Thanks")));
    events.push(entry(
        5,
        ThreadEvent::UserMessage {
            text: relay.clone(),
            attachments: vec![],
        },
    ));
    let view = thread_view(meta(), &events, RunState::default(), true);
    assert!(matches!(view.items.as_slice(),[
        ThreadItem::Card{answer:Some(value),..},
        ThreadItem::Agent{..},
        ThreadItem::User{text,..},
    ] if value==answer && text==&relay));
    assert!(
        crate::sidebar::row(meta(), &events, 0, true, "")
            .decisions
            .is_none()
    );
}
