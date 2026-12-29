use super::*;
use harness_contracts::{ThreadEvent, ThreadItem};

#[tokio::test]
async fn restarted_permission_is_inactive_before_open_and_never_resurfaces() {
    let (_home, deps, threads) = test_threads().await;
    let mut thread = deps.store().create("restart", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    for card in ["card-permission-A", "card-question-B"] {
        thread
            .append(ThreadEvent::Card {
                id: card.into(),
                question: card.into(),
                options: vec!["Allow".into(), "Refuse".into()],
                plan_revision: None,
                recommended: None,
                steps: vec![],
                approval: None,
                set: None,
            })
            .unwrap();
    }
    let pending = |view: &ThreadView| {
        view.items
            .iter()
            .filter_map(|item| match item {
                ThreadItem::Card {
                    id, answer: None, ..
                } => Some(id.clone()),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    let row = thread_rows(&threads).unwrap().pop().unwrap();
    assert_eq!(row.questions, 1);
    assert_eq!(row.decisions.unwrap()[0].id, "card-question-B");
    assert_eq!(
        pending(&session::stored_view(&deps, &id).unwrap()),
        ["card-question-B"]
    );
    assert_eq!(thread.replay().unwrap().len(), 2);
    let active = ThreadSession::open_owned(deps.clone(), &id).unwrap();
    assert_eq!(active.card_answerer().pending_ids().len(), 1);
    let events = thread.replay().unwrap();
    assert!(matches!(&events.last().unwrap().event,
        ThreadEvent::CardAnswer { id, answer, auto:true } if id == "card-permission-A" && session::dismissed(answer)));
    let running = session::ledger_view(&deps, &id, Some((active.hub(), true))).unwrap();
    assert_eq!(pending(&running), ["card-question-B"]);
}
