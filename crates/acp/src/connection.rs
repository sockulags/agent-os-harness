use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use agent_client_protocol_schema::v1 as acp;
use harness_contracts::{ProviderDefinition, VERSION};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot};

use crate::error::AcpError;
use crate::gate::{Gate, GateDecision, GateRequest, outcome_for};

const STDERR_TAIL_LINES: usize = 40;
const GATE_REFUSED: i64 = -32000;
const INTERNAL_ERROR: i64 = -32603;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

/// A `session/update` notification from one provider's agent.
#[derive(Debug, Clone)]
pub struct AgentEvent {
    pub provider: String,
    pub notification: acp::SessionNotification,
}

/// Spec 73: where a message sent into a running turn went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Steered {
    /// The running turn took it.
    Injected,
    /// No turn ran, so the agent left it for a normal prompt.
    NoTurn,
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

type Reply = Result<Value, AcpError>;

struct Shared {
    provider: String,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    closed: AtomicBool,
    stderr_tail: Mutex<VecDeque<String>>,
    outgoing: mpsc::UnboundedSender<String>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Shared {
    fn closed_error(&self) -> AcpError {
        let tail = lock(&self.stderr_tail);
        AcpError::Closed {
            stderr_tail: tail.iter().cloned().collect::<Vec<_>>().join("\n"),
        }
    }

    fn fail_pending(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let drained: Vec<_> = lock(&self.pending).drain().collect();
        for (_, sender) in drained {
            let _ = sender.send(Err(self.closed_error()));
        }
    }
}

/// One running ACP agent process and the JSON-RPC connection over its stdio.
pub struct AgentConnection {
    shared: Arc<Shared>,
    child: tokio::sync::Mutex<Option<Child>>,
    pid: Option<u32>,
    next_id: AtomicU64,
    in_flight: AtomicUsize,
}

impl Drop for AgentConnection {
    fn drop(&mut self) {
        if let Some(pid) = self.child.get_mut().as_ref().and_then(Child::id) {
            crate::tree::kill(pid);
        }
    }
}

struct InFlight<'a>(&'a AtomicUsize);

impl<'a> InFlight<'a> {
    fn new(counter: &'a AtomicUsize) -> Self {
        counter.fetch_add(1, Ordering::SeqCst);
        Self(counter)
    }
}

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

impl AgentConnection {
    /// Starts the provider's agent. Call `initialize` before anything else.
    pub fn spawn(
        definition: &ProviderDefinition,
        gate: Arc<dyn Gate>,
        events: mpsc::UnboundedSender<AgentEvent>,
    ) -> Result<Self, AcpError> {
        let mut command = Command::new(&definition.command);
        crate::tree::own_group(&mut command);
        crate::tree::no_window_async(&mut command);
        let mut child = command
            .args(&definition.args)
            .envs(&definition.env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|source| AcpError::Spawn {
                command: definition.command.clone(),
                source,
            })?;

        let (stdin, stdout, stderr) =
            match (child.stdin.take(), child.stdout.take(), child.stderr.take()) {
                (Some(stdin), Some(stdout), Some(stderr)) => (stdin, stdout, stderr),
                _ => {
                    return Err(AcpError::Spawn {
                        command: definition.command.clone(),
                        source: std::io::Error::other("stdio was not piped"),
                    });
                }
            };

        let (outgoing, mut outgoing_rx) = mpsc::unbounded_channel::<String>();
        let shared = Arc::new(Shared {
            provider: definition.id.clone(),
            pending: Mutex::new(HashMap::new()),
            closed: AtomicBool::new(false),
            stderr_tail: Mutex::new(VecDeque::new()),
            outgoing,
        });

        tokio::spawn(async move {
            let mut stdin = stdin;
            while let Some(mut line) = outgoing_rx.recv().await {
                line.push('\n');
                if stdin.write_all(line.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });

        let stderr_shared = Arc::clone(&shared);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let mut tail = lock(&stderr_shared.stderr_tail);
                if tail.len() == STDERR_TAIL_LINES {
                    tail.pop_front();
                }
                tail.push_back(line);
            }
        });

        let reader_shared = Arc::clone(&shared);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                dispatch(&reader_shared, &gate, &events, &line);
            }
            reader_shared.fail_pending();
        });

        Ok(Self {
            pid: child.id(),
            shared,
            child: tokio::sync::Mutex::new(Some(child)),
            next_id: AtomicU64::new(1),
            in_flight: AtomicUsize::new(0),
        })
    }

    pub fn provider(&self) -> &str {
        &self.shared.provider
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    /// The agent's last stderr lines, for error reports.
    pub fn stderr_tail(&self) -> String {
        let tail = lock(&self.shared.stderr_tail);
        tail.iter().cloned().collect::<Vec<_>>().join("\n")
    }

    /// True while a request to the agent, such as a prompt, waits for its answer.
    pub fn is_busy(&self) -> bool {
        self.in_flight.load(Ordering::SeqCst) > 0
    }

    pub async fn initialize(&self) -> Result<acp::InitializeResponse, AcpError> {
        let capabilities = acp::ClientCapabilities::new().fs(acp::FileSystemCapabilities::new()
            .read_text_file(true)
            .write_text_file(true));
        let request =
            acp::InitializeRequest::new(agent_client_protocol_schema::ProtocolVersion::V1)
                .client_capabilities(capabilities)
                .client_info(acp::Implementation::new("harness", VERSION));
        self.request("initialize", &request).await
    }

    /// Starts a session. `mcp_servers` are offered to the agent for this session only.
    pub async fn new_session(
        &self,
        cwd: &Path,
        mcp_servers: Vec<acp::McpServer>,
    ) -> Result<acp::NewSessionResponse, AcpError> {
        let request = acp::NewSessionRequest::new(cwd).mcp_servers(mcp_servers);
        self.request("session/new", &request).await
    }

    /// Loads an earlier session. The agent replays it as `session/update` events.
    pub async fn load_session(
        &self,
        session_id: &acp::SessionId,
        cwd: &Path,
        mcp_servers: Vec<acp::McpServer>,
    ) -> Result<acp::LoadSessionResponse, AcpError> {
        let request =
            acp::LoadSessionRequest::new(session_id.clone(), cwd).mcp_servers(mcp_servers);
        self.request("session/load", &request).await
    }

    pub async fn prompt(
        &self,
        session_id: &acp::SessionId,
        text: &str,
    ) -> Result<acp::PromptResponse, AcpError> {
        self.prompt_blocks(
            session_id,
            vec![acp::ContentBlock::Text(acp::TextContent::new(text))],
        )
        .await
    }

    /// A prompt with more than text, such as the images Lucas attached.
    pub async fn prompt_blocks(
        &self,
        session_id: &acp::SessionId,
        blocks: Vec<acp::ContentBlock>,
    ) -> Result<acp::PromptResponse, AcpError> {
        let request = acp::PromptRequest::new(session_id.clone(), blocks);
        self.request("session/prompt", &request).await
    }

    /// Spec 73: puts a message into the running turn. With no turn running the agent does not
    /// start one; the caller sends a normal prompt instead.
    pub async fn steer(
        &self,
        session_id: &acp::SessionId,
        blocks: Vec<acp::ContentBlock>,
    ) -> Result<Steered, AcpError> {
        let params = json!({
            "sessionId": session_id,
            "prompt": blocks,
            "_meta": {"steering": {"idleBehavior": "promptRequired"}},
        });
        let answer: Value = self.request(STEER_METHOD, &params).await?;
        Ok(match answer["outcome"].as_str() {
            Some("injected") => Steered::Injected,
            _ => Steered::NoTurn,
        })
    }

    /// Switches the session to one of the agent's own modes, such as a read-only mode.
    pub async fn set_mode(
        &self,
        session_id: &acp::SessionId,
        mode_id: &str,
    ) -> Result<(), AcpError> {
        let request = acp::SetSessionModeRequest::new(session_id.clone(), mode_id.to_owned());
        let _: serde_json::Value = self.request("session/set_mode", &request).await?;
        Ok(())
    }

    /// Sets one of the session's config options, such as its model, to one of its values.
    pub async fn set_config_option(
        &self,
        session_id: &acp::SessionId,
        config_id: &str,
        value: &str,
    ) -> Result<acp::SetSessionConfigOptionResponse, AcpError> {
        let request = acp::SetSessionConfigOptionRequest::new(
            session_id.clone(),
            config_id.to_owned(),
            value,
        );
        self.request("session/set_config_option", &request).await
    }

    /// Asks the agent to stop the running prompt; the prompt then ends with `cancelled`.
    pub fn cancel(&self, session_id: &acp::SessionId) -> Result<(), AcpError> {
        let params = acp::CancelNotification::new(session_id.clone());
        let line = serde_json::to_string(
            &json!({"jsonrpc": "2.0", "method": "session/cancel", "params": params}),
        )?;
        self.shared
            .outgoing
            .send(line)
            .map_err(|_| self.shared.closed_error())
    }

    /// Stops the agent process and everything it started, and waits for it to exit.
    pub async fn stop(&self) {
        if let Some(mut child) = self.child.lock().await.take() {
            if let Some(pid) = child.id() {
                let _ = tokio::task::spawn_blocking(move || crate::tree::kill(pid)).await;
            }
            let _ = child.kill().await;
        }
        self.shared.fail_pending();
    }

    async fn request<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
    ) -> Result<R, AcpError> {
        let _in_flight = InFlight::new(&self.in_flight);
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (sender, receiver) = oneshot::channel();
        lock(&self.shared.pending).insert(id, sender);
        if self.shared.closed.load(Ordering::SeqCst) {
            lock(&self.shared.pending).remove(&id);
            return Err(self.shared.closed_error());
        }
        let line = serde_json::to_string(
            &json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}),
        )?;
        if self.shared.outgoing.send(line).is_err() {
            lock(&self.shared.pending).remove(&id);
            return Err(self.shared.closed_error());
        }
        let value = receiver.await.map_err(|_| self.shared.closed_error())??;
        Ok(serde_json::from_value(value)?)
    }
}

fn dispatch(
    shared: &Arc<Shared>,
    gate: &Arc<dyn Gate>,
    events: &mpsc::UnboundedSender<AgentEvent>,
    line: &str,
) {
    // Adapters sometimes print logs on stdout; only JSON objects are protocol messages.
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        return;
    };
    let method = message.get("method").and_then(Value::as_str);
    let id = message.get("id").cloned();
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    match (method, id) {
        (None, Some(id)) => {
            let Some(id) = id.as_u64() else { return };
            let Some(sender) = lock(&shared.pending).remove(&id) else {
                return;
            };
            let reply = match message.get("error") {
                Some(error) => Err(AcpError::Rpc {
                    code: error.get("code").and_then(Value::as_i64).unwrap_or(0),
                    message: error
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned(),
                }),
                None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
            };
            let _ = sender.send(reply);
        }
        (Some(method), Some(id)) => {
            let method = method.to_owned();
            let shared = Arc::clone(shared);
            let gate = Arc::clone(gate);
            tokio::spawn(async move {
                let body = match answer(&shared.provider, gate.as_ref(), &method, params).await {
                    Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
                    Err((code, message)) => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": {"code": code, "message": message},
                    }),
                };
                let _ = shared.outgoing.send(body.to_string());
            });
        }
        (Some("session/update"), None) => {
            if let Ok(notification) = serde_json::from_value::<acp::SessionNotification>(params) {
                let _ = events.send(AgentEvent {
                    provider: shared.provider.clone(),
                    notification,
                });
            }
        }
        _ => {}
    }
}

type Answer = Result<Value, (i64, String)>;

fn parse<T: DeserializeOwned>(params: Value) -> Result<T, (i64, String)> {
    serde_json::from_value(params).map_err(|error| (INVALID_PARAMS, error.to_string()))
}

fn to_value<T: Serialize>(value: &T) -> Answer {
    serde_json::to_value(value).map_err(|error| (INTERNAL_ERROR, error.to_string()))
}

async fn answer(provider: &str, gate: &dyn Gate, method: &str, params: Value) -> Answer {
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
    use super::slice_lines;

    #[test]
    fn slices_lines_from_one() {
        let text = "a\nb\nc\n";
        assert_eq!(slice_lines(text, None, None), text);
        assert_eq!(slice_lines(text, Some(2), None), "b\nc\n");
        assert_eq!(slice_lines(text, Some(1), Some(2)), "a\nb\n");
    }
}
