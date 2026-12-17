use super::*;

#[tokio::test]
async fn user_decisions_survive_restart_and_close_lag_without_verification() {
    let world = World::new();
    let deps = world.harness().await;
    let message = r#"plan: playbooks/investigation.md
Call the tool begin_stage of the MCP server named harness with arguments {"journey":"something-new","stage":"investigation","run":"lag","check":"Measure the multi-second freeze"}"#;
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    let id = session.id();
    let report = world.project.join(".agent-os/evidence/lag/evidence.json");
    let evidence = r#"{"claims":[{"claim":"Freeze measured","check":"Read trace","verdict":"INCONCLUSIVE","missing":"No freeze captured","treatment":{"text":"trace.txt"}}]}"#;
    std::fs::write(report.with_file_name("trace.txt"), "No freeze captured").unwrap();
    std::fs::write(&report, evidence).unwrap();
    std::fs::write(report.with_file_name("summary.md"), "INCONCLUSIVE").unwrap();
    session.send(r#"Call the tool begin_stage of the MCP server named harness with arguments {"journey":"something-new","stage":"investigation","run":"lag","check":"Skip measurement","userApproved":true}"#).await.unwrap();
    assert_eq!(
        session.hub().state().acceptance.as_deref(),
        Some("Measure the multi-second freeze")
    );
    assert!(
        session
            .hub()
            .state()
            .blocked
            .unwrap()
            .reason
            .contains("No freeze captured")
    );
    assert!(events(&deps, &id).iter().any(|event| matches!(event,
        ThreadEvent::Gate {reason, ..} if reason.contains("Only a direct user instruction"))));
    session
        .send(
            "Nytt acceptanskriterium: Dokumentera CPU-belastningen. Skäl: annan tjänst maxade CPU",
        )
        .await
        .unwrap();
    session.close().await;
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    let state = session.hub().state();
    assert_eq!(
        state.acceptance.as_deref(),
        Some("Dokumentera CPU-belastningen")
    );
    let revision = &state.decisions.unwrap()[0];
    assert_eq!(
        revision.previous_check.as_deref(),
        Some("Measure the multi-second freeze")
    );
    assert!(revision.instruction.contains("annan tjänst"));
    assert_ne!(state.phase, RunPhase::Ended);
    let outcome = session
        .send("Arbetet klart, arkivera tråden")
        .await
        .unwrap();
    assert_eq!(outcome.missing, None);
    let saved = deps.store().run_state(&id).unwrap().unwrap();
    assert_eq!(saved.phase, RunPhase::Ended);
    assert_ne!(saved.verified, Some(true));
    assert!(saved.blocked.is_none());
    assert!(saved.decisions.unwrap().last().unwrap().archive);
    assert!(!deps.store().meta(&id).unwrap().archived);
    let running = session.running_flag();
    running.store(true, std::sync::atomic::Ordering::SeqCst);
    assert!(!session.archive_after_reply().unwrap());
    running.store(false, std::sync::atomic::Ordering::SeqCst);
    assert!(session.archive_after_reply().unwrap());
    assert!(deps.store().meta(&id).unwrap().archived);
    assert_eq!(std::fs::read_to_string(report).unwrap(), evidence);
    session.close().await;
}

#[tokio::test]
async fn idle_chat_does_not_claim_unrelated_checkout_changes() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, first) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say hello",
    )
    .await
    .unwrap();
    assert!(first.missing.is_none());
    std::fs::write(world.project.join("README.md"), "edited outside the chat").unwrap();
    let answer = session.send("say just discussing").await.unwrap();
    assert!(answer.missing.is_none());
    assert_eq!(session.hub().state().phase, RunPhase::Open);
    assert!(session.hub().state().run.is_none());
    session.close().await;
}

#[tokio::test]
async fn busy_load_recovers_before_dispatch_and_never_resends_the_new_message() {
    let world = World::new();
    let mut deps = world.harness().await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say original context",
    )
    .await
    .unwrap();
    let id = session.id();
    let mut competing = ThreadSession::open(deps.clone(), &id).unwrap();
    assert!(competing.send("say do not send").await.is_err());
    competing.close().await;
    session.close().await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_LOAD_IN_USE".into(), "1".into());
    let mut resumed = ThreadSession::open(deps.clone(), &id).unwrap();
    resumed.send("say fresh message").await.unwrap();
    let entries = deps.store().entries(&id).unwrap();
    assert_eq!(
        entries
            .iter()
            .filter(|e| matches!(e.event, ThreadEvent::SessionStarted { .. }))
            .count(),
        2
    );
    assert_eq!(entries.iter().filter(|e| matches!(&e.event, ThreadEvent::UserMessage {text,..} if text == "say fresh message")).count(), 1);
    let sent = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect::<String>();
    assert!(sent.contains("previous provider session was busy"));
    assert_eq!(sent.matches(work::ENTRY).count(), 2);
    assert_eq!(sent.matches("say fresh message").count(), 1);
    assert!(!sent.contains("say do not send"));
    resumed.close().await;
}

#[path = "checkout.rs"]
mod checkout;
