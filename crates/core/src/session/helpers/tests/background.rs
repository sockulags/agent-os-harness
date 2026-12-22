use super::*;
use harness_contracts::ThreadEvent as E;

type Sender = mpsc::UnboundedSender<AgentEvent>;

fn begin(id: &str) -> AgentEvent {
    event(
        json!({"sessionUpdate":"tool_call","toolCallId":id,"title":"Run the tests",
        "kind":"execute","status":"in_progress"}),
    )
}

fn says(text: &str) -> AgentEvent {
    event(json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}}))
}

/// A thread whose turn ended while a command runs.
async fn waiting() -> (tempfile::TempDir, ThreadSession, Sender) {
    let (home, mut session, _) = fixture().await;
    let (sender, events) = mpsc::unbounded_channel();
    session.events = Some(events);
    let message = E::UserMessage {
        text: "test it".into(),
        attachments: vec![],
    };
    session.record(message).unwrap();
    session.take(begin("task:b1")).unwrap();
    session
        .record(E::TurnEnded {
            stop_reason: "end_turn".into(),
        })
        .unwrap();
    session.watch_background();
    (home, session, sender)
}

async fn until(session: &ThreadSession, ready: impl Fn(&Canceller) -> bool) {
    let live = session.canceller();
    tokio::time::timeout(Duration::from_secs(3), async {
        while !ready(&live) {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

fn events(session: &ThreadSession) -> Vec<E> {
    let entries = session.deps.store().entries(&session.id()).unwrap();
    entries.into_iter().map(|entry| entry.event).collect()
}

#[tokio::test]
async fn a_command_counts_as_work_and_its_answer_reaches_the_thread_without_a_message() {
    let (_home, mut session, sender) = waiting().await;
    let idle = Duration::from_secs(session.deps.settings.agents.idle_stop_seconds);
    let later = Instant::now() + idle * 3;
    assert!(session.helpers.active_within(later, idle));
    let view = session.view().unwrap();
    assert!(!view.interrupted);
    assert_eq!(view.subagents[0].status, SubagentStatus::InProgress);
    assert!(
        view.items
            .iter()
            .all(|item| !matches!(item, harness_contracts::ThreadItem::Tool { .. }))
    );

    sender.send(finish("task:b1", "completed")).unwrap();
    sender.send(begin("turn:1")).unwrap();
    sender.send(says("All ")).unwrap();
    until(&session, |live| {
        live.active_helpers()
            .iter()
            .any(|row| row.id == "helper:turn:1")
    })
    .await;
    let view = session.view().unwrap();
    assert!(!view.interrupted);
    assert_eq!(view.subagents.last().unwrap().id, "turn:1");

    sender.send(says("passed.")).unwrap();
    sender.send(finish("turn:1", "completed")).unwrap();
    session.reclaim_events().await.unwrap();
    let all = events(&session);
    assert!(matches!(&all[all.len() - 2], E::AgentMessage { text } if text == "All passed."));
    assert!(
        matches!(&all[all.len() - 1], E::TurnEnded { stop_reason } if stop_reason == "end_turn")
    );
    let view = session.view().unwrap();
    assert!(!view.interrupted && view.subagents.is_empty());
    assert!(!session.helpers.active_within(later, idle));
    assert!(session.helpers.active_within(Instant::now(), idle));
    session.close().await;
}

#[tokio::test]
async fn work_lost_with_the_agent_wakes_the_thread_once() {
    let (_home, mut session, sender) = waiting().await;
    drop(sender);
    until(&session, |live| live.unattended()).await;
    let text = session.attend().await.unwrap().unwrap();
    assert!(text.contains("- Run the tests") && text.contains("no new permissions"));
    assert!(!session.helpers.active());
    assert_eq!(
        session.view().unwrap().subagents[0].status,
        SubagentStatus::Failed
    );
    assert_eq!(session.attend().await.unwrap(), None);

    // The woken turn started a command too, and lost it the same way.
    let (sender, stream) = mpsc::unbounded_channel();
    session.events = Some(stream);
    session
        .record(E::UserMessage {
            text,
            attachments: vec![],
        })
        .unwrap();
    session.take(begin("task:b2")).unwrap();
    session.watch_background();
    drop(sender);
    until(&session, |live| live.unattended()).await;
    assert_eq!(session.attend().await.unwrap(), None);
    session.close().await;
}

#[tokio::test]
async fn a_new_prompt_retires_the_lost_connection_before_the_wake() {
    let (_home, mut session, sender) = waiting().await;
    drop(sender);
    until(&session, |live| live.unattended()).await;
    session.reclaim_events().await.unwrap();
    assert!(session.events.is_none());
    assert!(!session.canceller().unattended());
    let (_sender, stream) = mpsc::unbounded_channel();
    session.events = Some(stream);
    session.take(begin("task:replacement")).unwrap();
    session.watch_background();
    assert_eq!(session.attend().await.unwrap(), None);
    assert!(session.helpers.active());
    session.close().await;
}

#[tokio::test]
async fn a_stop_by_the_user_wakes_nobody_and_closes_the_turn() {
    let (_home, mut session, sender) = waiting().await;
    sender.send(begin("turn:1")).unwrap();
    sender.send(says("Looking")).unwrap();
    until(&session, |live| live.active_helpers().len() == 2).await;
    session.canceller().stop_process().await;
    drop(sender);
    tokio::task::yield_now().await;
    session.reclaim_events().await.unwrap();
    assert_eq!(session.attend().await.unwrap(), None);
    assert!(!session.helpers.active());
    assert!(
        matches!(events(&session).last().unwrap(), E::TurnEnded { stop_reason } if stop_reason == "cancelled")
    );
    assert!(!session.view().unwrap().interrupted);
    session.close().await;
}

#[tokio::test]
async fn a_command_cut_off_by_closing_harness_can_be_continued() {
    let (_home, session, _sender) = waiting().await;
    let (deps, id) = (session.deps.clone(), session.id());
    drop(session);
    assert!(stored_view(&deps, &id).unwrap().interrupted);
    let mut reopened = ThreadSession::open(deps, &id).unwrap();
    let view = reopened.view().unwrap();
    assert!(view.interrupted);
    assert_eq!(view.subagents[0].status, SubagentStatus::Stopped);
    assert_eq!(reopened.attend().await.unwrap(), None);
    reopened.close().await;
}

#[tokio::test]
#[ignore = "uses a signed-in Claude account and HARNESS_TEST_CLAUDE_ACP pointing to its adapter JS"]
async fn live_background_answer() {
    let (_home, fixture, changed) = fixture().await;
    let mut deps = fixture.deps.clone();
    fixture.close().await;
    deps.providers[0].id = "claude".into();
    deps.providers[0].command = "node".into();
    deps.providers[0].args = vec![std::env::var("HARNESS_TEST_CLAUDE_ACP").unwrap()];
    let id = deps
        .store()
        .create("chat", "claude", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let mut session = ThreadSession::open(deps, &id).unwrap();
    std::fs::create_dir_all(&session.cwd).unwrap();
    tokio::time::timeout(Duration::from_secs(90), async {
        session.send("Test background delivery. Use Bash with run_in_background=true to run exactly 'sleep 12 && echo task-ok'. Immediately answer ONLY waiting and end your turn. Do not poll or call other tools. On completion answer ONLY background-ok.").await.unwrap();
        assert!(session.helpers.active(), "No background task after the prompt");
        loop {
            changed.notified().await;
            assert_eq!(session.attend().await.unwrap(), None);
            if events(&session).iter().any(|event| matches!(event, E::AgentMessage { text } if text.contains("background-ok"))) && !session.helpers.active() {
                break;
            }
        }
    }).await.unwrap();
    session.close().await;
}
