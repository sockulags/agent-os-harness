use super::*;
use serde_json::json;

async fn fixture() -> (tempfile::TempDir, ThreadSession, Arc<tokio::sync::Notify>) {
    let home = tempfile::tempdir().unwrap();
    let settings = Settings::default();
    let changed = Arc::new(tokio::sync::Notify::new());
    let signal = changed.clone();
    let deps = SessionDeps {
        legacy_workflow: false,
        home: home.path().into(),
        mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
        settings,
        providers: vec![ProviderDefinition {
            id: "fake".into(),
            command: "unused".into(),
            args: vec![],
            env: Default::default(),
            login_hint: None,
        }],
        probe: None,
        notify: Some(Arc::new(move |_| signal.notify_one())),
        live: None,
    };
    let id = deps
        .store()
        .create("chat", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    (home, ThreadSession::open(deps, &id).unwrap(), changed)
}

fn event(update: Value) -> AgentEvent {
    AgentEvent {
        provider: "fake".into(),
        notification: serde_json::from_value(json!({"sessionId":"a","update":update})).unwrap(),
    }
}

#[tokio::test]
async fn resuming_an_inherited_turn_checks_the_project_before_any_provider_action() {
    use harness_contracts::{ProjectMember, Trust};
    let (home, session, _) = fixture().await;
    let store = session.deps.store();
    let id = session.id();
    let chat = store
        .create("project", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let project = crate::projects::create(home.path(), "Shop", "", &chat).unwrap();
    for (thread, trust) in [(&chat, Trust::Ask), (&id, Trust::Standard)] {
        store
            .update_meta(thread, |meta| {
                meta.trust = trust;
                meta.member = Some(ProjectMember {
                    chat: thread == &chat,
                    project: project.id.clone(),
                });
            })
            .unwrap();
    }
    crate::projects::change(home.path(), &project.id, |p| {
        p.inherited_trust.insert(id.clone(), Trust::Standard);
        Ok(())
    })
    .unwrap();
    session.check_project_limit().unwrap();
    assert_eq!(session.hub.trust(), Trust::Ask);
    assert_eq!(store.meta(&id).unwrap().trust, Trust::Ask);
    store
        .update_meta(&chat, |meta| meta.trust = Trust::Full)
        .unwrap();
    session.check_project_limit().unwrap();
    assert_eq!(
        session.hub.trust(),
        Trust::Ask,
        "a wake cannot promote the thread"
    );
}

fn start(session: &mut ThreadSession, id: &str, name: &str) {
    session
        .take(event(json!({
            "sessionUpdate":"tool_call","toolCallId":id,"title":"Read issues",
            "_meta":{"claudeCode":{"toolName":name}},"status":"in_progress"
        })))
        .unwrap();
}

fn finish(id: &str, status: &str) -> AgentEvent {
    event(json!({"sessionUpdate":"tool_call_update","toolCallId":id,"status":status}))
}

#[tokio::test]
async fn late_helper_updates_change_the_sidebar_without_another_prompt() {
    let (_home, mut session, changed) = fixture().await;
    let live = session.canceller();
    let (sender, events) = mpsc::unbounded_channel();
    session.events = Some(events);
    start(&mut session, "a", "Agent");
    start(&mut session, "b", "Task");
    session
        .record(ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        })
        .unwrap();
    session.watch_background();
    assert_eq!(live.active_helpers().len(), 2);
    assert!(!session.view().unwrap().turn_running);
    let status = || {
        let id = session.id();
        let store = session.deps.store();
        crate::sidebar::row(
            store.meta(&id).unwrap(),
            &store.entries(&id).unwrap(),
            0,
            live.has_helpers(),
            "",
        )
        .status
    };
    use harness_contracts::ThreadStatus::{Running, Stuck};
    assert_eq!(status(), Running);
    changed.notified().await;
    for (id, completion, expected) in [("a", "completed", Running), ("b", "failed", Stuck)] {
        sender.send(finish(id, completion)).unwrap();
        tokio::time::timeout(Duration::from_secs(3), changed.notified())
            .await
            .unwrap();
        assert_eq!(status(), expected);
    }
    let helpers = session.view().unwrap().subagents;
    assert_eq!(helpers[0].status, SubagentStatus::Completed);
    assert_eq!(helpers[1].status, SubagentStatus::Failed);
    sender.send(finish("unrelated", "completed")).unwrap();
    session.reclaim_events().await.unwrap();
    assert!(session.events.is_some());
    assert!(
        matches!(session.deps.store().entries(&session.id()).unwrap().last().unwrap().event,
        ThreadEvent::ToolCallUpdate{ref id,..} if id=="unrelated")
    );
    session.close().await;
}

#[tokio::test]
async fn a_new_turn_can_take_back_the_stream_and_cancellation_releases_the_thread() {
    let (_home, mut session, _) = fixture().await;
    let (sender, events) = mpsc::unbounded_channel();
    session.events = Some(events);
    start(&mut session, "a", "Agent");
    session.watch_background();
    session.reclaim_events().await.unwrap();
    let live = session.canceller();
    assert!(live.has_helpers());
    sender.send(finish("a", "completed")).unwrap();
    let event = session.events.as_mut().unwrap().recv().await.unwrap();
    session.take(event).unwrap();
    assert!(!live.has_helpers());
    start(&mut session, "b", "Task");
    session.watch_background();
    live.cancel();
    assert!(!live.has_helpers());
    assert_eq!(
        session.view().unwrap().subagents[1].status,
        SubagentStatus::Stopped
    );
    session.close().await;
}

#[tokio::test]
async fn old_unfinished_calls_do_not_reappear_as_live_after_a_restart() {
    let (_home, mut session, _) = fixture().await;
    start(&mut session, "a", "Task");
    let deps = session.deps.clone();
    let id = session.id();
    drop(session);
    assert_eq!(
        stored_view(&deps, &id).unwrap().subagents[0].status,
        SubagentStatus::Stopped
    );
    let reopened = ThreadSession::open(deps, &id).unwrap();
    assert!(!reopened.canceller().has_helpers());
    assert_eq!(
        reopened.view().unwrap().subagents[0].status,
        SubagentStatus::Stopped
    );
    reopened.close().await;
}

mod background;

fn says(text: &str) -> AgentEvent {
    event(json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}}))
}

fn result() -> AgentEvent {
    event(json!({"sessionUpdate":"usage_update","used":10,"size":1000,
        "cost":{"amount":0.1,"currency":"USD"}}))
}

/// The thread's messages and turn ends, in the order the ledger has them.
fn told(session: &ThreadSession) -> Vec<String> {
    let entries = session.deps.store().entries(&session.id()).unwrap();
    entries
        .into_iter()
        .filter_map(|entry| match entry.event {
            ThreadEvent::UserMessage { text, .. } => Some(format!("user: {text}")),
            ThreadEvent::AgentMessage { text } => Some(format!("agent: {text}")),
            ThreadEvent::TurnEnded { .. } => Some("end".into()),
            _ => None,
        })
        .collect()
}

async fn until(session: &ThreadSession, changed: &tokio::sync::Notify, expected: &[&str]) {
    let waited = tokio::time::timeout(Duration::from_secs(3), async {
        while told(session) != expected {
            changed.notified().await;
        }
    });
    waited
        .await
        .expect("ledger did not reach the expected state");
}

#[tokio::test]
async fn an_agent_that_wakes_between_turns_is_shown_without_another_message() {
    let (_home, mut session, changed) = fixture().await;
    let (sender, events) = mpsc::unbounded_channel();
    session.events = Some(events);
    session.watch_background();
    sender.send(says("The tests ")).unwrap();
    sender.send(says("passed.")).unwrap();
    sender.send(result()).unwrap();
    until(&session, &changed, &["agent: The tests passed.", "end"]).await;
    // The next wake-up is its own turn, also when the context did not move.
    sender.send(says("Lint too.")).unwrap();
    sender.send(result()).unwrap();
    until(
        &session,
        &changed,
        &["agent: The tests passed.", "end", "agent: Lint too.", "end"],
    )
    .await;
    session.close().await;
}

#[tokio::test]
async fn words_between_turns_stay_before_the_next_message() {
    let (_home, mut session, _) = fixture().await;
    let (sender, events) = mpsc::unbounded_channel();
    session.events = Some(events);
    session.watch_background();
    sender.send(says("Shall I open a PR?")).unwrap();
    // The fixture has no agent to start, so the turn fails after the message is saved.
    assert!(session.send("merge this").await.is_err());
    assert_eq!(
        told(&session),
        ["agent: Shall I open a PR?", "user: merge this"]
    );
    session.close().await;
}

#[tokio::test]
async fn words_that_arrive_within_the_refresh_pause_are_shown_without_more_words() {
    let (_home, mut session, _) = fixture().await;
    let (sent, mut heard) = mpsc::unbounded_channel();
    session.deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.text.clone());
    }));
    for text in ["The", " bug", " is found."] {
        session.take(says(text)).unwrap();
    }
    assert_eq!(heard.recv().await.unwrap(), "The");
    // The agent is silent now, as while it writes a long command.
    let rest = tokio::time::timeout(Duration::from_secs(3), heard.recv()).await;
    assert_eq!(rest.unwrap().unwrap(), "The bug is found.");
    // Words that are a message already are not sent as live words again.
    for text in ["", " Next."] {
        session.take(says(text)).unwrap();
    }
    session.flush().unwrap();
    while heard.try_recv().is_ok() {}
    let pause = Duration::from_millis(session.deps.settings.threads.live_refresh_ms * 2);
    assert!(tokio::time::timeout(pause, heard.recv()).await.is_err());
    session.close().await;
}

#[tokio::test]
async fn a_result_separates_two_answers_in_one_stream() {
    let (_home, mut session, _) = fixture().await;
    for update in [says("Done."), result(), says("Merging now.")] {
        session.take(update).unwrap();
    }
    session.flush().unwrap();
    assert_eq!(told(&session), ["agent: Done.", "agent: Merging now."]);
    assert_eq!(session.view().unwrap().items.len(), 2);
    session.close().await;
}

#[tokio::test]
async fn a_command_started_between_turns_keeps_the_agent_alive() {
    let (_home, mut session, changed) = fixture().await;
    let (sender, events) = mpsc::unbounded_channel();
    session.events = Some(events);
    session.watch_background();
    let call = json!({"sessionUpdate":"tool_call","toolCallId":"t","title":"cargo test",
        "status":"in_progress"});
    sender.send(event(call)).unwrap();
    changed.notified().await;
    assert!(session.background.as_ref().unwrap().working());
    sender.send(finish("t", "completed")).unwrap();
    changed.notified().await;
    assert!(!session.background.as_ref().unwrap().working());
    session.close().await;
}
