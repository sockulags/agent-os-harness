use super::*;

fn user(text: &str) -> ThreadEvent {
    ThreadEvent::UserMessage {
        text: text.into(),
        attachments: vec![],
    }
}

#[test]
fn only_main_messages_and_steering_advance_the_order() {
    let later = "2026-12-09T12:00:00.000Z";
    let last = "2026-12-09T13:00:00.000Z";
    let mut worker = at(3, last, user("delegated instruction"));
    worker.worker = Some("w1".into());
    let mut entries = vec![
        at(1, T, user("first message")),
        at(
            2,
            last,
            ThreadEvent::AgentMessage {
                text: "update".into(),
            },
        ),
        worker,
        at(
            4,
            last,
            ThreadEvent::CardAnswer {
                id: "card".into(),
                answer: "Allow".into(),
                auto: false,
            },
        ),
        at(
            5,
            last,
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ),
    ];
    let lead = |log: &[LedgerEntry]| row(meta("z"), log, 0, false, later);
    let other = row(
        meta("a"),
        &[at(1, later, user("second thread"))],
        0,
        false,
        "",
    );
    let older = lead(&entries);
    assert_eq!(older.last_activity, last);
    assert!(
        !older.older,
        "a fresh result stays visible without reordering"
    );
    assert_eq!(sorted(vec![older, other.clone()])[0].meta.id, "a");
    entries.push(at(
        6,
        last,
        ThreadEvent::Steered {
            text: "follow up".into(),
            attachments: vec![],
        },
    ));
    assert_eq!(sorted(vec![other, lead(&entries)])[0].meta.id, "z");
    assert_eq!(
        lead(&[at(1, last, card("hello"))]).recency(),
        meta("z").created_at
    );
}
