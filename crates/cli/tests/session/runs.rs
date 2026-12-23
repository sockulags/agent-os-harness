use super::*;

const INVESTIGATION: &str = r#"plan: playbooks/investigation.md; look around; answer
Call the tool begin_stage of the MCP server named harness with arguments {"journey": "something-new", "stage": "investigation", "run": "look"}
Call the tool read_playbook of the MCP server named harness with arguments {"path": "playbooks/investigation.md"}
Remember this codeword for later: KIWI.
say The form has three fields.
Call the tool end_run of the MCP server named harness with arguments {}"#;

#[tokio::test]
async fn a_scripted_investigation_runs_to_its_end_and_resumes_after_a_restart() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, outcome) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        INVESTIGATION,
    )
    .await
    .unwrap();
    assert_eq!(outcome.stop_reason, "end_turn");
    assert_eq!(outcome.missing, None);
    let id = session.id();

    let state = session.hub().state();
    assert_eq!(state.phase, RunPhase::Ended);
    assert_eq!(state.run.as_deref(), Some("look"));
    assert_eq!(state.stages, ["investigation"]);

    let thread = deps.store().open(&id).unwrap();
    let events: Vec<ThreadEvent> = thread
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    assert!(matches!(&events[0], ThreadEvent::UserMessage { text, .. } if text == INVESTIGATION));
    assert!(
        matches!(&events[1], ThreadEvent::SessionStarted { mode: Some(mode), .. } if mode == "default")
    );
    let tools: Vec<&str> = events
        .iter()
        .filter_map(|event| match event {
            ThreadEvent::ToolUse { tool, .. } => Some(tool.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(tools, ["begin_stage", "read_playbook", "end_run"]);
    assert!(
        events
            .iter()
            .any(|event| matches!(event, ThreadEvent::Plan { entries, .. } if entries.len() == 3))
    );
    assert!(events.iter().any(
        |event| matches!(event, ThreadEvent::StageBegun { stage, .. } if stage == "investigation")
    ));
    assert!(events.iter().any(|event| matches!(event, ThreadEvent::AgentMessage { text } if text.contains("The form has three fields."))));
    let tail = &events[events.len() - 2..];
    assert!(
        matches!(&tail[0], ThreadEvent::TurnEnded { stop_reason } if stop_reason == "end_turn")
    );
    assert!(matches!(&tail[1], ThreadEvent::RunEnded { run } if run == "look"));

    assert_eq!(
        work::prompts(&world),
        [format!("{}\n\n{INVESTIGATION}\n", work::ENTRY)]
    );

    // Spec 28: the agent stops when idle, and comes back with session/load.
    let idle = Duration::from_secs(deps.settings.agents.idle_stop_seconds);
    assert!(!session.stop_if_idle(Instant::now()).await);
    assert!(session.stop_if_idle(Instant::now() + idle).await);
    assert!(!session.agent_running());
    let outcome = session.send("say still here").await.unwrap();
    assert_eq!(outcome.missing, None);
    assert!(session.agent_running());
    let saved = session.hub().state();
    assert_eq!(
        saved.phase,
        RunPhase::Open,
        "a new message after an ended run opens a new one"
    );
    session.close().await;

    // Spec 26: Harness restarts; the thread list shows the thread and it goes on.
    let deps = world.harness().await;
    let listed = deps.store().list().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, id);
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    assert_eq!(session.hub().state(), saved);
    assert!(!session.agent_running());
    session
        .send("What was the codeword I asked you to remember?\nCall the tool gate_status of the MCP server named harness")
        .await
        .unwrap();
    let events: Vec<ThreadEvent> = deps
        .store()
        .open(&id)
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    let last_reply = events
        .iter()
        .rev()
        .find_map(|event| match event {
            ThreadEvent::AgentMessage { text } => Some(text.clone()),
            _ => None,
        })
        .unwrap();
    assert!(last_reply.starts_with("KIWI"), "{last_reply}");
    assert!(
        last_reply.contains("Direct edits need no plan approval"),
        "{last_reply}"
    );
    assert_eq!(
        events
            .iter()
            .filter(|event| matches!(event, ThreadEvent::SessionStarted { .. }))
            .count(),
        1,
        "the restart loaded the session instead of starting a new one"
    );
    session.close().await;
}

#[tokio::test]
async fn at_auto_a_begun_run_stays_open_without_follow_ups_until_it_ends() {
    let world = World::new();
    let deps = world.harness().await;
    let message = r#"plan: playbooks/investigation.md
Call the tool begin_stage of the MCP server named harness with arguments {"journey": "something-new", "stage": "investigation", "run": "open"}"#;
    let (session, outcome) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    assert_eq!(outcome.missing, None);
    let events: Vec<ThreadEvent> = deps
        .store()
        .open(&session.id())
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    let turns = events
        .iter()
        .filter(|event| matches!(event, ThreadEvent::TurnEnded { .. }))
        .count();
    assert_eq!(turns, 1, "no follow-ups at trust Auto (spec 72)");
    let id = session.id();
    session.close().await;

    // After a restart the begun run is still open, and ends when the agent says so.
    let deps = world.harness().await;
    let mut session = ThreadSession::open(deps, &id).unwrap();
    let state = session.hub().state();
    assert_eq!(
        (state.phase, state.run.as_deref()),
        (RunPhase::Begun, Some("open"))
    );
    let outcome = session
        .send("Call the tool end_run of the MCP server named harness with arguments {}")
        .await
        .unwrap();
    assert_eq!(outcome.missing, None);
    assert_eq!(session.hub().state().phase, RunPhase::Ended);
    session.close().await;
}

#[tokio::test]
async fn without_a_project_the_thread_runs_in_a_scratch_folder() {
    let world = World::new();
    let deps = world.harness().await;
    let (session, _) = ThreadSession::start(deps.clone(), "fake", None, "say hello")
        .await
        .unwrap();
    assert!(deps.home.join("scratch").join(session.id()).is_dir());
    session.close().await;
}
