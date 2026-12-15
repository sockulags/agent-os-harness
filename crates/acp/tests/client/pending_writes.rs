use super::*;
use harness_acp::{AgentConnection, GateFuture};
use tokio::sync::oneshot;

struct Approval {
    decisions: mpsc::UnboundedSender<oneshot::Sender<GateDecision>>,
    permission: bool,
}

impl Gate for Approval {
    fn check(&self, _: &str, request: GateRequest) -> GateFuture {
        if matches!(request, GateRequest::Permission(_)) != self.permission {
            return Box::pin(async { GateDecision::Allow });
        }
        let (decide, result) = oneshot::channel();
        self.decisions.send(decide).unwrap();
        Box::pin(async move { result.await.unwrap() })
    }
}

async fn late_answer(stop: bool, permission: bool) {
    let state = tempfile::tempdir().unwrap();
    let target = state.path().join("late.txt");
    let (events, mut updates) = mpsc::unbounded_channel();
    let (decisions, mut requests) = mpsc::unbounded_channel();
    let gate = Arc::new(Approval {
        decisions,
        permission,
    });
    let agent =
        Arc::new(AgentConnection::spawn(&fake_provider(state.path()), gate, events).unwrap());
    agent.initialize().await.unwrap();
    let session = agent
        .new_session(state.path(), vec![])
        .await
        .unwrap()
        .session_id;
    let start = || {
        let prompt = format!("write {}", target.display());
        let agent = Arc::clone(&agent);
        let id = session.clone();
        tokio::spawn(async move { agent.prompt(&id, &prompt).await })
    };
    let pending = start();
    let answer = requests.recv().await.unwrap();
    if stop {
        agent.stop().await;
    } else {
        agent.cancel(&session).unwrap();
    }
    let _ = answer.send(GateDecision::Allow);
    if stop {
        assert!(pending.await.unwrap().is_err());
        // Both the reader and any detached gate tasks must have released the gate.
        assert!(requests.recv().await.is_none());
        assert!(
            !target.exists(),
            "a stopped agent wrote after the late approval"
        );
    } else {
        pending.await.unwrap().unwrap();
        let (_, text) = next_text(&mut updates).await;
        assert!(
            !target.exists(),
            "a cancelled prompt wrote after the late approval: {text}"
        );
        let fresh = start();
        requests
            .recv()
            .await
            .unwrap()
            .send(GateDecision::Allow)
            .unwrap();
        fresh.await.unwrap().unwrap();
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            "written by fake agent"
        );
        agent.stop().await;
    }
}

#[tokio::test]
async fn stopped_connection_cannot_apply_a_pending_write() {
    late_answer(true, false).await;
}

#[tokio::test]
async fn cancellation_invalidates_the_write_but_not_the_next_prompt() {
    late_answer(false, false).await;
}

#[tokio::test]
async fn cancellation_invalidates_permission_before_the_write() {
    late_answer(false, true).await;
}
