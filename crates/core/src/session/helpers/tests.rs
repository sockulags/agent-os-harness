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
    session.watch_helpers();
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
    sender.send(finish("unrelated", "completed")).unwrap();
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
    session.watch_helpers();
    session.reclaim_events().await.unwrap();
    let live = session.canceller();
    assert!(live.has_helpers());
    sender.send(finish("a", "completed")).unwrap();
    let event = session.events.as_mut().unwrap().recv().await.unwrap();
    session.take(event).unwrap();
    assert!(!live.has_helpers());
    start(&mut session, "b", "Task");
    session.watch_helpers();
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
