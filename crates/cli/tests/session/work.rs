use super::*;

pub(super) const ENTRY: &str =
    r#"Use the agent-os `work` skill. First call harness.read_playbook({"path":"SKILL.md"})."#;

pub(super) fn prompts(world: &World) -> Vec<String> {
    std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect()
}

#[tokio::test]
async fn the_first_work_message_invokes_the_selected_skill_by_reference() {
    let world = World::new();
    let mut deps = world.harness().await;
    let skill = format!("---\nname: work\n---\n{}", "Selected beta.\n".repeat(1024));
    std::fs::write(world.beta.join("skills/work/SKILL.md"), &skill).unwrap();
    // Have the scripted provider follow the invocation through the real MCP server.
    deps.providers[0].env.insert(
        "FAKE_ACP_SCRIPTS".into(),
        serde_json::json!([{
            "contains": ENTRY,
            "reply": r#"Call the tool read_playbook of the MCP server named harness with arguments {"path":"SKILL.md"}"#,
        }]).to_string(),
    );
    let message = "Hur fungerar flödet?\n\nVisa var det börjar.";
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    assert_eq!(prompts(&world), [format!("{ENTRY}\n\n{message}\n")]);
    let history = events(&deps, &session.id());
    assert!(
        history
            .iter()
            .any(|e| matches!(e, ThreadEvent::UserMessage { text, .. } if text == message))
    );
    assert!(
        history.iter().any(
            |e| matches!(e, ThreadEvent::AgentMessage { text } if text.trim() == skill.trim())
        )
    );
    assert_eq!(session.hub().state().read, ["SKILL.md"]);
    session.close().await;
}

#[tokio::test]
async fn a_draft_keeps_its_invocation_but_resuming_and_changing_trust_add_nothing() {
    let world = World::new();
    let deps = world.harness().await;
    let draft = ThreadSession::create(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "Draft",
        ThreadChoice {
            trust: Trust::Ask,
            ..Default::default()
        },
    )
    .unwrap();
    let id = draft.id();
    draft.close().await;
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    session.send("say hello").await.unwrap();
    session.choice_slot().set(ThreadChoice {
        trust: Trust::Full,
        ..Default::default()
    });
    session.send("say again").await.unwrap();
    assert_eq!(session.hub().trust(), Trust::Full);
    session.close().await;
    let mut resumed = ThreadSession::open(deps, &id).unwrap();
    resumed.send("say resumed").await.unwrap();
    assert_eq!(
        prompts(&world),
        [format!("{ENTRY}\n\nsay hello\nsay again\nsay resumed\n")]
    );
    resumed.close().await;
}

#[tokio::test]
async fn compaction_invokes_work_once_before_the_recorded_conversation() {
    let world = World::new();
    let deps = world.harness().await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say previous",
    )
    .await
    .unwrap();
    let id = session.id();
    session.close().await;
    let mut fresh = ThreadSession::compact(deps, &id).unwrap();
    fresh.send("say continue").await.unwrap();
    let sent = prompts(&world);
    assert_eq!(sent.len(), 2);
    for text in &sent {
        assert!(text.starts_with(ENTRY));
        assert_eq!(text.matches(ENTRY).count(), 1);
        assert!(!text.contains("The beta's work skill."));
    }
    let next = sent.iter().find(|s| s.ends_with("say continue\n")).unwrap();
    assert!(next.contains("#1 Lucas: say previous"));
    fresh.close().await;
}

#[tokio::test]
async fn fetching_a_new_beta_keeps_the_open_sessions_skill_and_slash_commands_together() {
    let world = World::new();
    let mut deps = world.harness().await;
    let git = |args: &[&str]| {
        assert!(
            Command::new("git")
                .current_dir(&world.beta)
                .args(["-c", "user.name=t", "-c", "user.email=t@example.test"])
                .args(args)
                .status()
                .unwrap()
                .success()
        );
    };
    git(&["init", "-q", "-b", "main"]);
    git(&["add", "."]);
    git(&["commit", "-qm", "original"]);
    deps.settings.agent_os = AgentOsSettings {
        repo: Some(world.beta.display().to_string()),
        git_ref: Some("main".into()),
        ..Default::default()
    };
    let mut session = ThreadSession::create(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "Draft",
        ThreadChoice::default(),
    )
    .unwrap();
    let work = world.beta.join("skills/work");
    std::fs::write(work.join("SKILL.md"), "A different beta").unwrap();
    std::fs::remove_file(work.join("playbooks/investigation.md")).unwrap();
    git(&["commit", "-qam", "replace the entry and remove a playbook"]);
    harness_core::agent_os::fetch(&deps.settings.agent_os, &deps.home).unwrap();

    session.send("/investigation say hello").await.unwrap();
    assert!(prompts(&world)[0].contains("playbooks/investigation.md"));
    session.send(r#"Call the tool read_playbook of the MCP server named harness with arguments {"path":"SKILL.md"}"#).await.unwrap();
    assert!(events(&deps, &session.id()).iter().any(
        |e| matches!(e, ThreadEvent::AgentMessage {text} if text.contains("The beta's work skill."))
    ));
    session.close().await;
}

#[tokio::test]
async fn show_media_and_a_final_link_give_one_file_per_turn_even_on_replay() {
    let world = World::new();
    let deps = world.harness().await;
    std::fs::write(world.project.join("shot.png"), b"png").unwrap();
    let show = r#"Call the tool show_media of the MCP server named harness with arguments {"paths":["shot.png"]}"#;
    let message = format!("{show}\n{show}\nsay Result [shot](./shot.png)");
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &message)
            .await
            .unwrap();
    let count = |items: &[ThreadItem]| {
        items
            .iter()
            .filter_map(|item| match item {
                ThreadItem::Agent { media, .. } => {
                    Some(media.iter().map(|g| g.files.len()).sum::<usize>())
                }
                _ => None,
            })
            .sum::<usize>()
    };
    assert_eq!(count(&session.view().unwrap().items), 1);
    let id = session.id();
    session.send("say Result [again](shot.png)").await.unwrap();
    session.close().await;
    std::fs::remove_file(world.project.join("shot.png")).unwrap();
    let replay = harness_core::session::stored_view(&deps, &id).unwrap();
    assert_eq!(count(&replay.items), 2);
}

#[tokio::test]
async fn standalone_html_in_work_is_one_prompt_without_a_run_or_report() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.providers[0].env.insert(
        "FAKE_ACP_SCRIPTS".into(),
        serde_json::json!([{
            "contains": ENTRY,
            "reply": "Call the tool read_playbook of the MCP server named harness with arguments {\"path\":\"SKILL.md\"}\nCall the tool show_html of the MCP server named harness with arguments {\"title\":\"Signe\",\"html\":\"<p>Seven endpoints</p>\"}"
        }]).to_string(),
    );
    let message = "Visa Signe-anropen som ett HTML-diagram.";
    let (session, outcome) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    assert_eq!(outcome.missing, None);
    assert_eq!(prompts(&world), [format!("{ENTRY}\n\n{message}\n")]);
    let history = events(&deps, &session.id());
    assert!(
        history
            .iter()
            .any(|e| matches!(e, ThreadEvent::Render{title,..} if title=="Signe"))
    );
    assert!(
        !history
            .iter()
            .any(|e| matches!(e, ThreadEvent::StageBegun { .. }))
    );
    assert!(session.hub().state().run.is_none());
    assert!(!world.project.join(".agent-os/evidence").exists());
    session.close().await;
}
