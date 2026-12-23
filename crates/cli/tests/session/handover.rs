use super::*;

#[tokio::test]
async fn spec_71_the_context_meter_and_compact_start_a_fresh_session() {
    let world = World::new();
    let deps = world.harness().await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "context 1000 200000\ncontext 1500 200000\ncontext 90000 200000\nplan: read; fix\nsay first",
    )
    .await
    .unwrap();
    let id = session.id();
    let view = session.view().unwrap();
    assert_eq!(
        view.context,
        Some(ContextUse {
            used: 90_000,
            size: 200_000
        })
    );
    // A step under a hundredth of the window does not reach the ledger.
    let steps = deps
        .store()
        .entries(&id)
        .unwrap()
        .into_iter()
        .filter(|entry| matches!(entry.event, ThreadEvent::Context { .. }))
        .count();
    assert_eq!(steps, 2);
    session.close().await;

    let mut session = ThreadSession::compact(deps.clone(), &id).unwrap();
    assert_eq!(deps.store().meta(&id).unwrap().session_id, None);
    session.send("say second").await.unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.context, None);
    assert!(view.items.iter().any(
        |item| matches!(item, ThreadItem::Compacted { provider, auto: false } if provider == "fake")
    ));
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "second"))
    );
    session.close().await;
}

#[tokio::test]
async fn spec_70_another_main_agent_takes_over_and_slash_names_a_playbook() {
    let world = World::new();
    let mut deps = world.harness().await;
    let mut other = fake(&world.agent_state);
    other.id = "other".into();
    deps.providers.push(other);
    deps.probe = Some(matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("other", Some("default"), CheckStatus::Pass),
    ]));
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say first",
    )
    .await
    .unwrap();
    let id = session.id();
    session.close().await;

    let mut session = ThreadSession::switch_main_agent(deps.clone(), &id, "other", None).unwrap();
    let meta = deps.store().meta(&id).unwrap();
    assert_eq!((meta.provider.as_str(), meta.session_id), ("other", None));
    session.send("say second").await.unwrap();
    let events: Vec<ThreadEvent> = deps
        .store()
        .entries(&id)
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    assert!(events.contains(&ThreadEvent::MainAgentChanged {
        from: "fake".into(),
        to: "other".into(),
    }));
    assert!(events.contains(&ThreadEvent::AgentMessage {
        text: "second".into()
    }));
    let view = session.view().unwrap();
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::AgentChanged { to, .. } if to == "other"))
    );
    session.close().await;

    let work = world.beta.join("skills").join("work");
    assert_eq!(
        session::expand_command("/investigation look at the form", &work),
        "Run the agent-os playbook `playbooks/investigation.md`: read it with read_playbook and follow it.\n\nlook at the form"
    );
    assert_eq!(
        session::expand_command("/nothing here", &work),
        "/nothing here"
    );
    assert_eq!(session::expand_command("/../x", &work), "/../x");
    let commands = session::playbook_commands(&deps);
    assert_eq!(commands[0].name, "investigation");
}

#[tokio::test]
async fn spec_73_a_full_context_goes_on_in_a_fresh_session() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "context 100000 200000\nsay first",
    )
    .await
    .unwrap();
    let id = session.id();
    session.send("say second").await.unwrap();
    let compacted = |deps: &SessionDeps| {
        events(deps, &id)
            .into_iter()
            .filter(|event| matches!(event, ThreadEvent::Compacted { .. }))
            .collect::<Vec<_>>()
    };
    // Half full is not full.
    assert!(compacted(&deps).is_empty());
    session
        .send("context 180000 200000\nsay third")
        .await
        .unwrap();
    let before = deps.store().meta(&id).unwrap().session_id;
    session.send("say fourth").await.unwrap();
    assert_eq!(
        compacted(&deps),
        vec![ThreadEvent::Compacted {
            provider: "fake".into(),
            auto: true
        }]
    );
    let after = deps.store().meta(&id).unwrap().session_id;
    assert!(after.is_some() && after != before);
    let view = session.view().unwrap();
    assert_eq!(view.context, None);
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Compacted { auto: true, .. }))
    );
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "fourth"))
    );
    session.close().await;
}

#[tokio::test]
async fn spec_73_another_provider_and_model_take_over_and_read_the_thread() {
    let world = World::new();
    let mut deps = world.harness().await;
    let mut other = fake(&world.agent_state);
    other.id = "other".into();
    deps.providers.push(other);
    deps.probe = Some(matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("other", Some("default"), CheckStatus::Pass),
    ]));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say first",
    )
    .await
    .unwrap();
    let id = session.id();
    session.send("say second").await.unwrap();
    session.close().await;

    let decision = |revision, index, text: &str| {
        harness_core::memory::change(
            &deps.home,
            &world.project,
            &id,
            harness_contracts::MemoryChange {
                revision,
                index,
                text: Some(text.into()),
            },
        )
        .unwrap()
    };
    decision(0, None, "Retired value A1");
    decision(1, Some(0), "Current value B2");
    let mut session =
        ThreadSession::switch_main_agent(deps.clone(), &id, "other", Some("strong".into()))
            .unwrap();
    let meta = deps.store().meta(&id).unwrap();
    assert_eq!(meta.provider, "other");
    assert_eq!(meta.model.as_deref(), Some("strong"));
    session.send("which model").await.unwrap();
    session
        .send(r#"Call the tool read_thread of the MCP server named harness with arguments {"from": 1, "to": 2}"#)
        .await
        .unwrap();
    let said: Vec<String> = events(&deps, &id)
        .into_iter()
        .filter_map(|event| match event {
            ThreadEvent::AgentMessage { text } => Some(text),
            _ => None,
        })
        .collect();
    assert!(said.contains(&"model: strong".to_owned()));
    let sent = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect::<String>();
    assert!(sent.contains("Current value B2"));
    assert!(!sent.contains("Retired value A1"));
    let read = said.last().unwrap();
    assert!(read.contains("Messages #1 to #2 of"), "{read}");
    assert!(read.contains("#1 User: say first"), "{read}");
    assert!(read.contains("#2 Main agent (fake): first"), "{read}");
    session.close().await;
}
