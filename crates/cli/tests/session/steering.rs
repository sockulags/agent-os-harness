use super::*;

#[tokio::test]
async fn spec_73_a_message_goes_into_the_running_turn() {
    let world = World::new();
    let mut deps = world.harness().await;
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let id = session.id();
    let steerer = session.steerer();
    // With no turn running there is nothing to go into; the message waits for a turn.
    assert!(!steerer.steer("say early".into(), Vec::new()).await.unwrap());
    while heard.try_recv().is_ok() {}
    let watch = async {
        heard.recv().await.unwrap();
        steerer
            .steer("look at the footer too".into(), Vec::new())
            .await
    };
    let (outcome, injected) = tokio::join!(session.send("wait"), watch);
    assert_eq!(outcome.unwrap().stop_reason, "end_turn");
    assert!(injected.unwrap());
    let events = events(&deps, &id);
    let steered = events
        .iter()
        .position(|event| {
            event
                == &ThreadEvent::Steered {
                    text: "look at the footer too".into(),
                    attachments: Vec::new(),
                }
        })
        .expect("the steered message is in the ledger");
    let waiting = events
        .iter()
        .position(|event| {
            event
                == &ThreadEvent::AgentMessage {
                    text: "waiting".into(),
                }
        })
        .unwrap();
    let reply = events
        .iter()
        .position(|event| {
            event
                == &ThreadEvent::AgentMessage {
                    text: "steered: look at the footer too".into(),
                }
        })
        .unwrap();
    // The words before the user's message stay before it.
    assert!(waiting < steered && steered < reply);
    let view = session.view().unwrap();
    assert!(view.items.iter().any(|item| matches!(
        item,
        ThreadItem::User { text, steered: true, .. } if text == "look at the footer too"
    )));
    session.close().await;
}

#[tokio::test]
async fn spec_73_an_agent_without_steering_leaves_the_message_waiting() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_NO_STEER".into(), "1".into());
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    while heard.try_recv().is_ok() {}
    let steerer = session.steerer();
    let canceller = session.canceller();
    let watch = async {
        heard.recv().await.unwrap();
        let injected = steerer.steer("say more".into(), Vec::new()).await;
        canceller.cancel();
        injected
    };
    let (outcome, injected) = tokio::join!(session.send("wait"), watch);
    outcome.unwrap();
    assert!(!injected.unwrap());
    assert!(
        !events(&deps, &session.id())
            .iter()
            .any(|event| matches!(event, ThreadEvent::Steered { .. }))
    );
    session.close().await;
}

#[tokio::test]
async fn ambiguous_reply_does_not_authorize_automatic_redelivery() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_STEER_OUTCOME".into(), "unexpected".into());
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    while heard.try_recv().is_ok() {}
    let steerer = session.steerer();
    let watch = async {
        heard.recv().await.unwrap();
        steerer.steer("only docs".into(), vec![]).await
    };
    let (outcome, receipt) = tokio::join!(session.send("wait"), watch);
    assert_eq!(outcome.unwrap().stop_reason, "end_turn");
    assert!(receipt.unwrap_err().contains("unconfirmed"));
    session.send("say next").await.unwrap();
    let rows = events(&deps, &session.id());
    assert_eq!(
        rows.iter()
            .filter(
                |e| matches!(e, ThreadEvent::AgentMessage {text} if text == "steered: only docs")
            )
            .count(),
        1
    );
    assert!(
        !rows
            .iter()
            .any(|e| matches!(e, ThreadEvent::Steered { .. }))
    );
    session.close().await;
}
