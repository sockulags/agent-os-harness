//! U2 ground truth: the ACP client and supervisor against the scripted fake agent.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use harness_acp::schema as acp;
use harness_acp::{AgentEvent, Gate, GateDecision, GateRequest, Supervisor};
use harness_contracts::{AgentsSettings, ProviderDefinition};
use tokio::sync::mpsc;

const FAKE: &str = "fake";

fn fake_provider(state: &Path) -> ProviderDefinition {
    ProviderDefinition {
        id: FAKE.into(),
        command: env!("CARGO_BIN_EXE_fake-acp-agent").into(),
        args: Vec::new(),
        env: BTreeMap::from([("FAKE_ACP_STATE".into(), state.display().to_string())]),
        login_hint: None,
    }
}

fn supervisor(
    state: &Path,
    idle_stop_seconds: u64,
    gate: Arc<dyn Gate>,
) -> (Supervisor, mpsc::UnboundedReceiver<AgentEvent>) {
    let (events, received) = mpsc::unbounded_channel();
    let settings = AgentsSettings { idle_stop_seconds };
    (
        Supervisor::new([fake_provider(state)], &settings, gate, events),
        received,
    )
}

fn allow_all() -> Arc<dyn Gate> {
    Arc::new(|_: &str, _: &GateRequest| GateDecision::Allow)
}

fn text_of(event: &AgentEvent) -> Option<(&'static str, String)> {
    let (kind, chunk) = match &event.notification.update {
        acp::SessionUpdate::AgentMessageChunk(chunk) => ("agent", chunk),
        acp::SessionUpdate::UserMessageChunk(chunk) => ("user", chunk),
        _ => return None,
    };
    match &chunk.content {
        acp::ContentBlock::Text(text) => Some((kind, text.text.clone())),
        _ => None,
    }
}

async fn next_text(events: &mut mpsc::UnboundedReceiver<AgentEvent>) -> (&'static str, String) {
    loop {
        let event = events.recv().await.expect("agent events stay open");
        if let Some(text) = text_of(&event) {
            return text;
        }
    }
}

#[tokio::test]
async fn initializes_opens_a_session_and_prompts() {
    let state = tempfile::tempdir().unwrap();
    let (mut supervisor, mut events) = supervisor(state.path(), 60, allow_all());

    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    let initialized = supervisor.initialize_response(FAKE).unwrap();
    assert!(initialized.agent_capabilities.load_session);

    let session = agent
        .new_session(state.path(), Vec::new())
        .await
        .unwrap()
        .session_id;
    let response = agent.prompt(&session, "hello").await.unwrap();

    assert_eq!(response.stop_reason, acp::StopReason::EndTurn);
    assert_eq!(
        next_text(&mut events).await,
        ("agent", "echo: hello".into())
    );
    supervisor.stop_all().await;
}

#[tokio::test]
async fn allowed_permission_lets_the_agent_write() {
    let state = tempfile::tempdir().unwrap();
    let target = state.path().join("out").join("allowed.txt");
    let (mut supervisor, mut events) = supervisor(state.path(), 60, allow_all());
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    let session = agent
        .new_session(state.path(), Vec::new())
        .await
        .unwrap()
        .session_id;

    agent
        .prompt(&session, &format!("write {}", target.display()))
        .await
        .unwrap();

    assert_eq!(next_text(&mut events).await, ("agent", "write done".into()));
    assert_eq!(
        std::fs::read_to_string(&target).unwrap(),
        "written by fake agent"
    );
    supervisor.stop_all().await;
}

#[tokio::test]
async fn refused_permission_reaches_the_agent_as_refused() {
    let state = tempfile::tempdir().unwrap();
    let target = state.path().join("refused.txt");
    let gate: Arc<dyn Gate> = Arc::new(|_: &str, request: &GateRequest| match request {
        GateRequest::Permission(_) => GateDecision::Refuse {
            reason: "no begin_stage".into(),
        },
        _ => GateDecision::Allow,
    });
    let (mut supervisor, mut events) = supervisor(state.path(), 60, gate);
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    let session = agent
        .new_session(state.path(), Vec::new())
        .await
        .unwrap()
        .session_id;

    agent
        .prompt(&session, &format!("write {}", target.display()))
        .await
        .unwrap();

    assert_eq!(
        next_text(&mut events).await,
        ("agent", "permission refused".into())
    );
    assert!(!target.exists());
    supervisor.stop_all().await;
}

#[tokio::test]
async fn a_write_the_gate_refuses_never_reaches_disk() {
    let state = tempfile::tempdir().unwrap();
    let target = state.path().join("protected.txt");
    let gate: Arc<dyn Gate> = Arc::new(|_: &str, request: &GateRequest| match request {
        GateRequest::WriteFile { .. } => GateDecision::Refuse {
            reason: "protected path".into(),
        },
        _ => GateDecision::Allow,
    });
    let (mut supervisor, mut events) = supervisor(state.path(), 60, gate);
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    let session = agent
        .new_session(state.path(), Vec::new())
        .await
        .unwrap()
        .session_id;

    agent
        .prompt(&session, &format!("write {}", target.display()))
        .await
        .unwrap();

    let (_, text) = next_text(&mut events).await;
    assert_eq!(
        text,
        "write refused: refused by Harness gate: protected path"
    );
    assert!(!target.exists());
    supervisor.stop_all().await;
}

#[tokio::test]
async fn cancel_ends_a_running_prompt() {
    let state = tempfile::tempdir().unwrap();
    let (mut supervisor, mut events) = supervisor(state.path(), 60, allow_all());
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    let session = agent
        .new_session(state.path(), Vec::new())
        .await
        .unwrap()
        .session_id;

    let running = tokio::spawn({
        let agent = Arc::clone(&agent);
        let session = session.clone();
        async move { agent.prompt(&session, "wait").await }
    });
    assert_eq!(next_text(&mut events).await, ("agent", "waiting".into()));
    assert!(agent.is_busy());

    agent.cancel(&session).unwrap();

    let response = running.await.unwrap().unwrap();
    assert_eq!(response.stop_reason, acp::StopReason::Cancelled);
    assert!(!agent.is_busy());
    supervisor.stop_all().await;
}

#[tokio::test]
async fn load_session_replays_after_a_restart() {
    let state = tempfile::tempdir().unwrap();
    let (mut supervisor, mut events) = supervisor(state.path(), 60, allow_all());
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    let session = agent
        .new_session(state.path(), Vec::new())
        .await
        .unwrap()
        .session_id;
    agent.prompt(&session, "remember me").await.unwrap();
    assert_eq!(
        next_text(&mut events).await,
        ("agent", "echo: remember me".into())
    );
    let first_pid = agent.pid();

    supervisor.stop(FAKE).await;
    assert!(!supervisor.is_running(FAKE));
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    assert_ne!(agent.pid(), first_pid);
    agent
        .load_session(&session, state.path(), Vec::new())
        .await
        .unwrap();

    assert_eq!(next_text(&mut events).await, ("user", "remember me".into()));
    supervisor.stop_all().await;
}

#[tokio::test]
async fn agents_start_lazily_and_stop_when_idle() {
    let state = tempfile::tempdir().unwrap();
    let (mut supervisor, _events) = supervisor(state.path(), 30, allow_all());
    assert!(!supervisor.is_running(FAKE));
    assert!(supervisor.sample(Instant::now()).is_empty());

    let started = Instant::now();
    supervisor.agent(FAKE, started).await.unwrap();
    assert!(supervisor.is_running(FAKE));

    let stopped = supervisor
        .stop_idle(started + Duration::from_secs(29))
        .await;
    assert!(stopped.is_empty());
    assert!(supervisor.is_running(FAKE));

    let stopped = supervisor
        .stop_idle(started + Duration::from_secs(30))
        .await;
    assert_eq!(stopped, vec![FAKE.to_owned()]);
    assert!(!supervisor.is_running(FAKE));
}

#[tokio::test]
async fn a_busy_agent_is_not_stopped_for_idleness() {
    let state = tempfile::tempdir().unwrap();
    let (mut supervisor, mut events) = supervisor(state.path(), 30, allow_all());
    let started = Instant::now();
    let agent = supervisor.agent(FAKE, started).await.unwrap();
    let session = agent
        .new_session(state.path(), Vec::new())
        .await
        .unwrap()
        .session_id;
    let running = tokio::spawn({
        let agent = Arc::clone(&agent);
        let session = session.clone();
        async move { agent.prompt(&session, "wait").await }
    });
    next_text(&mut events).await;

    let late = started + Duration::from_secs(300);
    assert!(supervisor.stop_idle(late).await.is_empty());
    agent.cancel(&session).unwrap();
    running.await.unwrap().unwrap();

    assert!(
        supervisor
            .stop_idle(late + Duration::from_secs(29))
            .await
            .is_empty()
    );
    assert_eq!(
        supervisor.stop_idle(late + Duration::from_secs(30)).await,
        vec![FAKE.to_owned()]
    );
}

#[tokio::test]
async fn samples_cpu_and_memory_of_running_agents() {
    let state = tempfile::tempdir().unwrap();
    let (mut supervisor, _events) = supervisor(state.path(), 60, allow_all());
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();

    let first = Instant::now();
    let samples = supervisor.sample(first);
    assert_eq!(samples.len(), 1);
    assert_eq!(samples[0].provider, FAKE);
    assert_eq!(Some(samples[0].pid), agent.pid());
    assert!(samples[0].memory_bytes > 0);
    assert_eq!(samples[0].cpu_percent, None);

    let second = supervisor.sample(first + Duration::from_secs(1));
    assert!(second[0].cpu_percent.is_some());
    supervisor.stop_all().await;
}

#[tokio::test]
async fn a_missing_command_is_a_spawn_error() {
    let (events, _received) = mpsc::unbounded_channel();
    let provider = ProviderDefinition {
        id: "missing".into(),
        command: "harness-no-such-agent".into(),
        args: Vec::new(),
        env: BTreeMap::new(),
        login_hint: None,
    };
    let mut supervisor =
        Supervisor::new([provider], &AgentsSettings::default(), allow_all(), events);
    let error = supervisor
        .agent("missing", Instant::now())
        .await
        .err()
        .unwrap();
    assert!(matches!(error, harness_acp::AcpError::Spawn { .. }));
    assert!(matches!(
        supervisor
            .agent("other", Instant::now())
            .await
            .err()
            .unwrap(),
        harness_acp::AcpError::UnknownProvider(_)
    ));
}

#[tokio::test]
async fn a_dead_agent_fails_requests_instead_of_hanging() {
    let state = tempfile::tempdir().unwrap();
    let (mut supervisor, _events) = supervisor(state.path(), 60, allow_all());
    let agent = supervisor.agent(FAKE, Instant::now()).await.unwrap();
    agent.stop().await;
    let error = agent
        .new_session(state.path(), Vec::new())
        .await
        .err()
        .unwrap();
    assert!(matches!(error, harness_acp::AcpError::Closed { .. }));
}

#[tokio::test]
async fn stopping_an_agent_stops_the_processes_it_started() {
    use std::io::Read;
    use std::net::TcpListener;

    let state = tempfile::tempdir().unwrap();

    let timeout = Duration::from_secs(10);
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let mut provider = fake_provider(state.path());
    provider.env.insert(
        "FAKE_ACP_CHILD".into(),
        listener.local_addr().unwrap().to_string(),
    );
    let (events, _received) = mpsc::unbounded_channel();
    let settings = AgentsSettings {
        idle_stop_seconds: 60,
    };
    let mut supervisor = Supervisor::new([provider], &settings, allow_all(), events);
    supervisor.agent(FAKE, Instant::now()).await.unwrap();

    let (ready, connected) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = ready.send(listener.accept());
    });
    let (mut child, _) = connected
        .recv_timeout(timeout)
        .expect("the agent's child connects before shutdown")
        .unwrap();
    child.set_read_timeout(Some(timeout)).unwrap();

    supervisor.stop_all().await;

    // The supervisor waits for the agent. Only its child owns the other socket.
    match child.read(&mut [0]) {
        Ok(0) => {}
        Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => {}
        result => panic!("expected the child socket to close, got {result:?}"),
    }
}

#[path = "client/pending_writes.rs"]
mod pending_writes;
