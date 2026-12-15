use super::*;
use std::path::PathBuf;
use tokio::sync::watch;

const GATE_REFUSED: i64 = -32000;
const INTERNAL_ERROR: i64 = -32603;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

#[derive(Default)]
pub(super) struct Sessions {
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    closed: bool,
    cancelled: HashMap<String, watch::Sender<bool>>,
    titles: HashMap<String, HashMap<String, String>>,
}

impl Sessions {
    pub(super) fn close(&self) {
        let mut state = lock(&self.state);
        state.closed = true;
        state.cancelled.clear();
        state.titles.clear();
    }

    pub(super) fn cancel(&self, id: &str) {
        let mut state = lock(&self.state);
        state.titles.remove(id);
        state
            .cancelled
            .entry(id.into())
            .or_insert_with(|| watch::channel(true).0)
            .send_replace(true);
    }

    pub(super) fn new_prompt(&self, id: &str) {
        let mut state = lock(&self.state);
        state.titles.remove(id);
        if state.cancelled.get(id).is_some_and(|tx| *tx.borrow()) {
            state.cancelled.remove(id);
        }
    }

    pub(super) fn observe(&self, notification: &acp::SessionNotification) {
        use acp::{SessionUpdate, ToolCallStatus};
        let (id, title, status) = match &notification.update {
            SessionUpdate::ToolCall(call) => {
                (&call.tool_call_id, Some(&call.title), Some(&call.status))
            }
            SessionUpdate::ToolCallUpdate(update) => (
                &update.tool_call_id,
                update.fields.title.as_ref(),
                update.fields.status.as_ref(),
            ),
            _ => return,
        };
        let mut state = lock(&self.state);
        if state.closed {
            return;
        }
        let titles = state
            .titles
            .entry(notification.session_id.to_string())
            .or_default();
        let id = id.0.to_string();
        if matches!(
            status,
            Some(ToolCallStatus::Completed | ToolCallStatus::Failed)
        ) {
            titles.remove(&id);
        } else if let Some(title) = title {
            titles.insert(id, title.clone());
        }
    }

    // Bind before spawning. A later prompt must never revive an older waiting request.
    pub(super) fn bind(&self, gate: &Arc<dyn Gate>, params: &Value) -> Pending {
        let mut state = lock(&self.state);
        let cancelled = match params.get("sessionId").and_then(Value::as_str) {
            Some(id) if !state.closed => state
                .cancelled
                .entry(id.into())
                .or_insert_with(|| watch::channel(false).0)
                .subscribe(),
            _ => watch::channel(true).1,
        };
        let title = params["sessionId"].as_str().and_then(|session| {
            let call = params["toolCall"]["toolCallId"].as_str()?;
            state.titles.get(session)?.get(call).cloned()
        });
        Pending {
            title,
            gate: gate.clone(),
            cancelled,
        }
    }
}

pub(super) struct Pending {
    title: Option<String>,
    gate: Arc<dyn Gate>,
    cancelled: watch::Receiver<bool>,
}

impl Pending {
    async fn check(&mut self, provider: &str, request: GateRequest) -> GateDecision {
        let refused = || GateDecision::Refuse {
            reason: "The agent or prompt stopped.".into(),
        };
        let decision = tokio::select! {
            biased;
            _ = self.cancelled.wait_for(|cancelled| *cancelled) => return refused(),
            decision = async { self.gate.check_with_title(provider, request, self.title.as_deref()).await } => decision,
        };
        if self.cancelled.has_changed().is_err() || *self.cancelled.borrow() {
            refused()
        } else {
            decision
        }
    }
}

type Answer = Result<Value, (i64, String)>;

fn parse<T: DeserializeOwned>(params: Value) -> Result<T, (i64, String)> {
    serde_json::from_value(params).map_err(|error| (INVALID_PARAMS, error.to_string()))
}

fn to_value<T: Serialize>(value: &T) -> Answer {
    serde_json::to_value(value).map_err(|error| (INTERNAL_ERROR, error.to_string()))
}

pub(super) async fn answer(
    provider: &str,
    gate: &mut Pending,
    method: &str,
    params: Value,
) -> Answer {
    match method {
        "session/request_permission" => {
            let request: acp::RequestPermissionRequest = parse(params)?;
            let options = request.options.clone();
            let decision = gate
                .check(provider, GateRequest::Permission(Box::new(request)))
                .await;
            to_value(&acp::RequestPermissionResponse::new(outcome_for(
                &options, &decision,
            )))
        }
        "fs/write_text_file" => {
            let request: acp::WriteTextFileRequest = parse(params)?;
            let path = request.path.clone();
            refuse_unless_allowed(
                gate.check(
                    provider,
                    GateRequest::WriteFile {
                        session_id: request.session_id.to_string(),
                        path: path.clone(),
                    },
                )
                .await,
            )?;
            write_file(&path, &request.content).await?;
            to_value(&acp::WriteTextFileResponse::new())
        }
        "fs/read_text_file" => {
            let request: acp::ReadTextFileRequest = parse(params)?;
            refuse_unless_allowed(
                gate.check(
                    provider,
                    GateRequest::ReadFile {
                        session_id: request.session_id.to_string(),
                        path: request.path.clone(),
                    },
                )
                .await,
            )?;
            let content = tokio::fs::read_to_string(&request.path)
                .await
                .map_err(|error| (INTERNAL_ERROR, error.to_string()))?;
            let content = slice_lines(&content, request.line, request.limit);
            to_value(&acp::ReadTextFileResponse::new(content))
        }
        other => Err((METHOD_NOT_FOUND, format!("Harness does not handle {other}"))),
    }
}

fn refuse_unless_allowed(decision: GateDecision) -> Result<(), (i64, String)> {
    match decision {
        GateDecision::Allow => Ok(()),
        GateDecision::Refuse { reason } => {
            Err((GATE_REFUSED, format!("refused by Harness gate: {reason}")))
        }
    }
}

async fn write_file(path: &PathBuf, content: &str) -> Result<(), (i64, String)> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| (INTERNAL_ERROR, error.to_string()))?;
    }
    tokio::fs::write(path, content)
        .await
        .map_err(|error| (INTERNAL_ERROR, error.to_string()))
}

/// `line` counts from 1, as in ACP.
fn slice_lines(content: &str, line: Option<u32>, limit: Option<u32>) -> String {
    if line.is_none() && limit.is_none() {
        return content.to_owned();
    }
    let skip = line.map_or(0, |line| line.saturating_sub(1) as usize);
    let take = limit.map_or(usize::MAX, |limit| limit as usize);
    content
        .split_inclusive('\n')
        .skip(skip)
        .take(take)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_label_must_match_the_call_and_session_in_this_prompt() {
        let sessions = Sessions::default();
        let gate: Arc<dyn Gate> = Arc::new(|_: &str, _: &GateRequest| GateDecision::Allow);
        let label = |session: &str, call: &str| {
            sessions
                .bind(
                    &gate,
                    &json!({"sessionId":session,"toolCall":{"toolCallId":call}}),
                )
                .title
        };
        let update = |kind: &str, status: &str| {
            serde_json::from_value(json!({
            "sessionId":"a","update":{"sessionUpdate":kind,"toolCallId":"exec", "kind":"execute",
            "title":"harness: read_playbook", "status":status}
        })).unwrap()
        };
        sessions.observe(&update("tool_call", "pending"));
        assert_eq!(
            label("a", "exec").as_deref(),
            Some("harness: read_playbook")
        );
        assert_eq!(label("b", "exec"), None);
        assert_eq!(label("a", "other"), None);
        sessions.observe(&update("tool_call_update", "completed"));
        assert_eq!(label("a", "exec"), None);
        sessions.observe(&update("tool_call", "pending"));
        sessions.new_prompt("a");
        assert_eq!(label("a", "exec"), None);
    }

    #[tokio::test]
    async fn cancellation_is_local_and_old_requests_stay_cancelled_after_a_new_prompt() {
        let sessions = Sessions::default();
        let gate: Arc<dyn Gate> = Arc::new(|_: &str, _: &GateRequest| GateDecision::Allow);
        let bind = |id: &str| sessions.bind(&gate, &json!({"sessionId": id}));
        let read = |id: &str| GateRequest::ReadFile {
            session_id: id.into(),
            path: "test.txt".into(),
        };
        let mut old = bind("a");
        let mut other = bind("b");
        sessions.cancel("a");
        let mut delayed = bind("a");
        sessions.new_prompt("a");
        assert!(matches!(
            old.check("fake", read("a")).await,
            GateDecision::Refuse { .. }
        ));
        assert!(matches!(
            delayed.check("fake", read("a")).await,
            GateDecision::Refuse { .. }
        ));
        assert_eq!(other.check("fake", read("b")).await, GateDecision::Allow);
        assert_eq!(
            bind("a").check("fake", read("a")).await,
            GateDecision::Allow
        );
        sessions.close();
        assert!(matches!(
            other.check("fake", read("b")).await,
            GateDecision::Refuse { .. }
        ));
        assert!(matches!(
            bind("b").check("fake", read("b")).await,
            GateDecision::Refuse { .. }
        ));
    }

    #[test]
    fn slices_lines_from_one() {
        let text = "a\nb\nc\n";
        assert_eq!(slice_lines(text, None, None), text);
        assert_eq!(slice_lines(text, Some(2), None), "b\nc\n");
        assert_eq!(slice_lines(text, Some(1), Some(2)), "a\nb\n");
    }
}
