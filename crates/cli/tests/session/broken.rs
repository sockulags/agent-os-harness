//! Turns that break off: what is known to have arrived, and that the next message works.
use super::*;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

fn receipt(session: &mut ThreadSession) -> Arc<AtomicBool> {
    let arrived = Arc::new(AtomicBool::new(false));
    let seen = Arc::clone(&arrived);
    session.on_delivery(move || seen.store(true, Ordering::SeqCst));
    arrived
}

#[tokio::test]
async fn an_agent_that_died_is_started_again_for_the_next_message() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, _) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), "say hi")
            .await
            .unwrap();
    let arrived = receipt(&mut session);
    assert!(session.send("say half\ndie").await.is_err());
    assert!(arrived.load(Ordering::SeqCst));
    session.send("say back again").await.unwrap();
    let replies: Vec<_> = session
        .view()
        .unwrap()
        .items
        .into_iter()
        .filter_map(|item| match item {
            ThreadItem::Agent { text, .. } => Some(text),
            _ => None,
        })
        .collect();
    assert_eq!(replies, ["hi", "half", "back again"]);

    let arrived = receipt(&mut session);
    assert!(session.send("fail no network").await.is_err());
    assert!(arrived.load(Ordering::SeqCst), "the agent answered");
    session.close().await;
}

#[tokio::test]
async fn a_message_no_agent_was_there_to_take_is_not_called_delivered() {
    let world = World::new();
    let mut deps = world.harness().await;
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), "say hi")
            .await
            .unwrap();
    let id = session.id();
    session.close().await;
    deps.providers[0].command = "no-such-agent".into();
    let mut session = ThreadSession::open(deps, &id).unwrap();
    let arrived = receipt(&mut session);
    assert!(session.send("say hello").await.is_err());
    assert!(!arrived.load(Ordering::SeqCst));
    session.close().await;
}
