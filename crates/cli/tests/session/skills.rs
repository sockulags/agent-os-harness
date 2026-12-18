use super::*;
use harness_contracts::SkillChange;
use harness_core::skills::Catalog;

async fn standalone(world: &World) -> SessionDeps {
    let mut deps = world.harness().await;
    deps.legacy_workflow = false;
    deps.settings.agent_os = Default::default();
    std::fs::remove_dir_all(&world.beta).unwrap();
    deps
}

#[tokio::test]
async fn ordinary_chat_and_file_edits_need_neither_a_skill_nor_a_run() {
    let world = World::new();
    let deps = standalone(&world).await;
    let (mut session, outcome) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say Hello",
    )
    .await
    .unwrap();
    assert_eq!(outcome.missing, None);
    assert_eq!(work::prompts(&world), ["say Hello\n"]);
    let path = world.project.join("out.html");
    let outcome = session
        .send(&format!("write {}", path.display()))
        .await
        .unwrap();
    assert_eq!(outcome.missing, None);
    assert!(path.exists());
    assert!(session.hub().state().run.is_none());
    assert!(!world.project.join(".agent-os").exists());
    let id = session.id();
    session.close().await;
    let mut session = ThreadSession::open(deps, &id).unwrap();
    session.send("say Another").await.unwrap();
    assert_eq!(
        work::prompts(&world),
        [format!(
            "say Hello\nwrite {}\nsay Another\n",
            path.display()
        )]
    );
    session.close().await;
}

#[tokio::test]
async fn present_reads_instructions_on_demand_and_renders_in_the_reply() {
    let world = World::new();
    let mut deps = standalone(&world).await;
    deps.providers[0].env.insert(
        "FAKE_ACP_SCRIPTS".into(),
        serde_json::json!([{
            "contains": "global:present",
            "reply": "Call the tool read_skill of the MCP server named harness with arguments {\"id\":\"global:present\"}\nCall the tool show_html of the MCP server named harness with arguments {\"title\":\"Signe\",\"html\":\"<figure>Seven endpoints</figure>\"}"
        }]).to_string(),
    );
    let (session, outcome) =
        ThreadSession::start(deps.clone(), "fake", None, "/present Visa Signe")
            .await
            .unwrap();
    assert_eq!(outcome.missing, None);
    assert_eq!(
        work::prompts(&world),
        [
            "Use the skill `present` via harness.read_skill with id `global:present`.\n\nVisa Signe\n"
        ]
    );
    let history = events(&deps, &session.id());
    assert!(
        history
            .iter()
            .any(|e| matches!(e, ThreadEvent::AgentMessage{text} if text.contains("--chart-1")))
    );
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
    session.close().await;
}

#[tokio::test]
async fn main_agent_can_propose_then_share_a_skill_across_providers() {
    let world = World::new();
    let deps = standalone(&world).await;
    let markdown = "---\nname: expenses\ndescription: Check receipts\n---\nList costs.";
    let message = format!(
        "Call the tool write_skill of the MCP server named harness with arguments {}",
        serde_json::json!({"markdown":markdown})
    );
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &message)
            .await
            .unwrap();
    let other = Catalog::new(&deps.home, None, "gemini");
    assert!(
        other
            .list()
            .unwrap()
            .iter()
            .any(|s| s.draft && s.name == "expenses" && !s.enabled)
    );
    other
        .change(SkillChange::Publish {
            name: "expenses".into(),
            markdown: markdown.into(),
        })
        .unwrap();
    assert_eq!(other.inspect("global:expenses", None).unwrap(), markdown);
    session.close().await;
}

#[tokio::test]
async fn a_legacy_explore_thread_retains_history_and_resets_the_session_and_trust() {
    let world = World::new();
    let deps = standalone(&world).await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say Hello",
    )
    .await
    .unwrap();
    let id = session.id();
    session.close().await;
    let path = deps.home.join("threads").join(&id).join("meta.json");
    let mut stored = serde_json::to_value(deps.store().meta(&id).unwrap()).unwrap();
    stored["mode"] = serde_json::json!("explore");
    stored["trust"] = serde_json::json!("full");
    stored["sessionId"] = serde_json::json!("old");
    std::fs::write(&path, stored.to_string()).unwrap();
    let meta = deps.store().meta(&id).unwrap();
    assert_eq!(meta.trust, Trust::Ask);
    assert!(serde_json::to_value(&meta).unwrap().get("mode").is_none());
    assert!(meta.session_id.is_none());
    assert!(
        events(&deps, &id)
            .iter()
            .any(|e| matches!(e,ThreadEvent::UserMessage{text,..} if text=="say Hello"))
    );
}

#[tokio::test]
async fn stale_settings_and_an_old_blocker_do_not_reactivate_a_workflow() {
    let world = World::new();
    let mut deps = standalone(&world).await;
    deps.settings.agent_os.path = Some(world.beta.display().to_string());
    let (session, _) = ThreadSession::start(deps.clone(), "fake", None, "say Hello")
        .await
        .unwrap();
    let id = session.id();
    session.close().await;
    let thread = deps.store().open(&id).unwrap();
    let stale = harness_contracts::RunState {
        run: Some("old-report".into()),
        phase: RunPhase::Begun,
        quality_issue: Some("missing report".into()),
        ..Default::default()
    };
    thread.save_run_state(&stale).unwrap();
    drop(thread);
    assert!(
        session::stored_view(&deps, &id)
            .unwrap()
            .run
            .quality_issue
            .is_none()
    );
    let mut reopened = ThreadSession::open(deps, &id).unwrap();
    assert!(reopened.hub().state().run.is_none());
    assert_eq!(reopened.send("say Another").await.unwrap().missing, None);
    reopened.close().await;
}

#[tokio::test]
async fn command_permissions_change_on_the_next_turn_in_an_open_thread() {
    use harness_contracts::SettingScope;
    use harness_core::settings_change::{ChangeRequest, SettingsFiles};
    let world = World::new();
    let deps = standalone(&world).await;
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say Hello",
    )
    .await
    .unwrap();
    session.hub().set_trust(Trust::Standard);
    let id = session.id();
    let files = SettingsFiles::new(&deps.home);
    let change = |key, value| {
        files
            .change(ChangeRequest {
                scope: SettingScope::Global,
                key,
                value: serde_json::json!(value),
                reason: "Permissions test",
                thread: None,
                project: None,
            })
            .unwrap()
    };
    let command = "gh issue edit 2523 --add-label status:claimed";
    change("gate.permissions.githubIssues", "deny");
    session.send(&format!("run {command}")).await.unwrap();
    assert!(events(&deps,&id).iter().any(|e|matches!(e,ThreadEvent::Gate {rule,subject,..} if rule=="command-permission" && subject==command)));
    // Also cover a named check that would run in Harness itself.
    change("checks.commands.dry", "git push --dry-run");
    change("gate.permissions.gitPush", "deny");
    session.send(r#"Call the tool run_check of the MCP server named harness with arguments {"name":"dry"}"#).await.unwrap();
    let history = events(&deps, &id);
    assert!(
        history
            .iter()
            .any(|e| matches!(e, ThreadEvent::ToolUse{tool,result,..}
        if tool=="run_check" && result.contains("gate.permissions.gitPush")))
    );
    change("gate.permissions.githubIssues", "allow");
    session.send(&format!("run {command}")).await.unwrap();
    let history = events(&deps, &id);
    assert!(history.iter().any(|e|matches!(e,ThreadEvent::AgentMessage {text} if text.contains(&format!("ran: {command}")))));
    assert!(
        !history
            .iter()
            .any(|e| matches!(e,ThreadEvent::Gate {rule,..} if rule=="confirm"))
    );
    session.close().await;
}
