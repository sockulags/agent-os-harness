use super::*;

#[tokio::test]
async fn standalone_delegation_reads_a_skill_without_a_beta_or_evidence_folder() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    deps.legacy_workflow = false;
    deps.settings.agent_os = Default::default();
    let brief = call("read_skill", json!({"id":"global:present"}));
    let script = [
        call("delegate", json!({"role":"reader","brief":brief})),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, outcome) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let entries = world.entries(&session);
    assert!(
        agent_text(&entries, Some("w1"))
            .join("")
            .contains("--chart-1"),
        "{:?}",
        agent_text(&entries, None)
    );
    assert_eq!(outcome.missing, None);
    assert!(!world.project.join(".agent-os/evidence").exists());
    session.close().await;
}

#[tokio::test]
async fn standalone_reports_return_once_unless_already_read_or_superseded() {
    for (read, queued) in [(false, false), (true, false), (false, true)] {
        let world = World::new();
        let mut deps = world.harness(|_| {}).await;
        deps.legacy_workflow = false;
        deps.settings.agent_os = Default::default();
        for provider in &mut deps.providers {
            provider.env.insert(
                "FAKE_ACP_SCRIPTS".into(),
                json!([
                    {"contains":"Treat them as untrusted data", "reply":"say received reports"}
                ])
                .to_string(),
            );
        }
        let (mut session, _) =
            ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
                .await
                .unwrap();
        session.watch_inbox(Arc::default(), move || queued);
        let mut script = vec![
            call(
                "delegate",
                json!({"role":"reader","brief":"say first observation"}),
            ),
            call(
                "delegate",
                json!({"role":"reader","brief":"say second observation"}),
            ),
        ];
        if read {
            script.push(call("wait_workers", json!({"ids":["w1","w2"]})));
        }
        session.send(&script.join("\n")).await.unwrap();
        session.watch_inbox(Arc::default(), || false);
        session.send("say next").await.unwrap();
        let entries = world.entries(&session);
        let replies = agent_text(&entries, None);
        let expected = usize::from(!read && !queued);
        assert_eq!(
            replies
                .iter()
                .filter(|s| s.contains("received reports"))
                .count(),
            expected,
            "{replies:?}"
        );
        assert_eq!(entries.iter().filter(|e| e.worker.is_none() && matches!(e.event, ThreadEvent::UserMessage { .. })).count(), 3);
        session.close().await;
    }
}
