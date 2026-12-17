use super::*;

/// Spec 73: where a message sent into a running turn went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Steered {
    /// The running turn took it.
    Injected,
    /// No turn ran, so the agent left it for a normal prompt.
    NoTurn,
    Unknown,
}

/// Spec 73: the request of the ACP steering extension, which Claude's and Codex's adapters
/// advertise in `InitializeResponse._meta.steering.supported`.
const STEER_METHOD: &str = "_session/steering";

/// Spec 73: whether the agent takes messages into a running turn.
pub fn steers(initialized: &acp::InitializeResponse) -> bool {
    initialized
        .meta
        .as_ref()
        .and_then(|meta| meta.get("steering"))
        .and_then(|steering| steering.get("supported"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

fn native(response: &acp::InitializeResponse) -> bool {
    !steers(response)
        && response
            .agent_info
            .as_ref()
            .is_some_and(|info| info.name == "Antigravity ACP Server")
}

#[derive(Default)]
pub(super) struct Native {
    enabled: AtomicBool,
    active: Mutex<HashMap<String, u64>>,
}

impl Native {
    pub(super) fn configure(&self, response: &acp::InitializeResponse) {
        self.enabled.store(native(response), Ordering::Release);
    }

    pub(super) fn started(&self, session: &acp::SessionId, id: u64) {
        if self.enabled.load(Ordering::Acquire) {
            lock(&self.active).insert(session.to_string(), id);
        }
    }

    pub(super) fn finished(&self, id: u64) {
        if self.enabled.load(Ordering::Acquire) {
            // Serialize receipt of the outer reply with submitting a second prompt.
            lock(&self.active).retain(|_, pending| *pending != id);
        }
    }

    pub(super) fn cancel(&self, session: &acp::SessionId) {
        lock(&self.active).remove(&session.to_string());
    }
}

impl AgentConnection {
    pub fn native_steering(&self) -> bool {
        self.shared.steering.enabled.load(Ordering::Acquire)
    }

    /// Spec 73: puts a message into the running turn. With no turn running the agent does not
    /// start one; the caller sends a normal prompt instead.
    pub async fn steer(
        &self,
        session_id: &acp::SessionId,
        blocks: Vec<acp::ContentBlock>,
    ) -> Result<Steered, AcpError> {
        if self.native_steering() {
            let prompt = acp::PromptRequest::new(session_id.clone(), blocks);
            // Do not call prompt_blocks here. It resets cancellation and permission
            // bookkeeping for the outer turn. Never replay a possibly accepted prompt.
            let (request, reply) = {
                let active = lock(&self.shared.steering.active);
                let Some(id) = active.get(&session_id.to_string()) else {
                    return Ok(Steered::NoTurn);
                };
                if !lock(&self.shared.pending).contains_key(id) {
                    return Ok(Steered::NoTurn);
                }
                self.begin("session/prompt", &prompt)?
            };
            // A lost second response must not leave the main turn stuck. No
            // automatic replay, even when the original turn completes normally.
            let response: acp::PromptResponse =
                match tokio::time::timeout(std::time::Duration::from_secs(30), self.receive(reply))
                    .await
                {
                    Ok(result) => result?,
                    Err(_) => {
                        lock(&self.shared.pending).remove(&request);
                        return Ok(Steered::Unknown);
                    }
                };
            return Ok(match response.stop_reason {
                acp::StopReason::EndTurn => Steered::Injected,
                _ => Steered::Unknown,
            });
        }
        let params = json!({
            "sessionId": session_id,
            "prompt": blocks,
            "_meta": {"steering": {"idleBehavior": "promptRequired"}},
        });
        let answer: Value = self.request(STEER_METHOD, &params).await?;
        Ok(match answer["outcome"].as_str() {
            Some("injected") => Steered::Injected,
            Some("promptRequired") => Steered::NoTurn,
            _ => Steered::Unknown,
        })
    }
}
