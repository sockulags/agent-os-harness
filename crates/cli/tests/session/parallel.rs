use super::*;

#[tokio::test]
async fn parallel_agents_can_be_steered_and_cancelled_independently() {
    let world = World::new();
    let mut deps = world.harness().await;
    let state = world.root.path().join("second-agent");
    std::fs::create_dir_all(&state).unwrap();
    let mut second = fake(&state);
    second.id = "second".into();
    deps.providers.push(second);
    deps.probe = Some(matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("second", Some("default"), CheckStatus::Pass),
    ]));
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel();
    deps.live = Some(Arc::new(move |id: &str, _: &LiveText| {
        let _ = sent.send(id.to_owned());
    }));
    let (mut a, _) = ThreadSession::start(deps.clone(), "fake", None, "say first")
        .await
        .unwrap();
    let (mut b, _) = ThreadSession::start(deps.clone(), "second", None, "say second")
        .await
        .unwrap();
    let (aid, bid) = (a.id(), b.id());
    let cancel = a.canceller();
    let steer = b.steerer();
    while heard.try_recv().is_ok() {}
    let control = async {
        let one = heard.recv().await.unwrap();
        let two = heard.recv().await.unwrap();
        assert_ne!(one, two);
        assert!(one == aid || two == aid);
        assert!(one == bid || two == bid);
        cancel.cancel();
        assert!(steer.steer("only second".into(), vec![]).await.unwrap());
    };
    let (first, second, ()) = tokio::join!(a.send("wait"), b.send("wait"), control);
    assert_eq!(first.unwrap().stop_reason, "cancelled");
    assert_eq!(second.unwrap().stop_reason, "end_turn");
    let reply = ThreadEvent::AgentMessage {
        text: "steered: only second".into(),
    };
    assert!(!events(&deps, &aid).contains(&reply));
    assert!(events(&deps, &bid).contains(&reply));
    a.close().await;
    b.close().await;
}
