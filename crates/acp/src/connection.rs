use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use agent_client_protocol_schema::v1 as acp;
use harness_contracts::{ProviderDefinition, VERSION};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Child;
use tokio::sync::{mpsc, oneshot};

use crate::error::AcpError;
use crate::gate::{Gate, GateDecision, GateRequest, outcome_for};

const STDERR_TAIL_LINES: usize = 40;

mod incoming;

/// A `session/update` notification from one provider's agent.
#[derive(Debug, Clone)]
pub struct AgentEvent {
    pub provider: String,
    pub notification: acp::SessionNotification,
}

pub mod tasks;

mod steering;
pub use steering::{Steered, steers};

type Reply = Result<Value, AcpError>;

struct Shared {
    provider: String,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    closed: AtomicBool,
    incoming: incoming::Sessions,
    antigravity: bool,
    steering: steering::Native,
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
        self.incoming.close();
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
    close_input: std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    pid: Option<u32>,
    next_id: AtomicU64,
    in_flight: AtomicUsize,
}

impl Drop for AgentConnection {
    fn drop(&mut self) {
        self.shared.fail_pending();
        if let Some(close) = lock(&self.close_input).take() {
            let _ = close.send(());
        } else if let Some(pid) = self.child.get_mut().as_ref().and_then(Child::id) {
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
        Self::spawn_for(definition, gate, events, None)
    }

    /// Google requires the process cwd to match the ACP workspace. Other adapters
    /// retain their launcher directory (including relative npx paths).
    pub fn spawn_for(
        definition: &ProviderDefinition,
        gate: Arc<dyn Gate>,
        events: mpsc::UnboundedSender<AgentEvent>,
        cwd: Option<&Path>,
    ) -> Result<Self, AcpError> {
        Self::spawn_owned(definition, gate, events, cwd, None)
    }

    /// Attribute managed processes to their originating Harness ledger.
    pub fn spawn_owned(
        definition: &ProviderDefinition,
        gate: Arc<dyn Gate>,
        events: mpsc::UnboundedSender<AgentEvent>,
        cwd: Option<&Path>,
        thread: Option<&str>,
    ) -> Result<Self, AcpError> {
        let (mut command, managed) = crate::crab::adapter(
            definition,
            cwd.filter(|_| crate::is_antigravity(definition)),
            thread,
        )
        .map_err(|source| AcpError::Spawn {
            command: definition.command.clone(),
            source,
        })?;
        if crate::is_antigravity(definition)
            && let Some(cwd) = cwd
        {
            command.current_dir(cwd);
        }
        crate::tree::own_group(&mut command);
        crate::tree::no_window_async(&mut command);
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(!managed)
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
            incoming: incoming::Sessions::default(),
            antigravity: crate::is_antigravity(definition),
            steering: steering::Native::default(),
            stderr_tail: Mutex::new(VecDeque::new()),
            outgoing,
        });

        let (close, closed) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(async move {
            let write = async move {
                let mut stdin = stdin;
                while let Some(mut line) = outgoing_rx.recv().await {
                    line.push('\n');
                    if stdin.write_all(line.as_bytes()).await.is_err()
                        || stdin.flush().await.is_err()
                    {
                        break;
                    }
                }
            };
            tokio::select! {
                () = write => {}
                _ = closed, if managed => {}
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
            close_input: Mutex::new(managed.then_some(close)),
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
        self.introduce(None).await
    }

    /// Also asks the agent to report its background work, see `tasks`.
    pub async fn initialize_with_tasks(&self) -> Result<acp::InitializeResponse, AcpError> {
        self.introduce(tasks::capability()).await
    }

    async fn introduce(
        &self,
        extra: Option<acp::Meta>,
    ) -> Result<acp::InitializeResponse, AcpError> {
        let capabilities = acp::ClientCapabilities::new()
            .fs(acp::FileSystemCapabilities::new()
                .read_text_file(true)
                .write_text_file(true))
            .meta(extra);
        let request =
            acp::InitializeRequest::new(agent_client_protocol_schema::ProtocolVersion::V1)
                .client_capabilities(capabilities)
                .client_info(acp::Implementation::new("harness", VERSION));
        let response = self.request("initialize", &request).await?;
        if self.shared.antigravity {
            self.shared.steering.configure(&response);
        }
        Ok(response)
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
        self.shared.incoming.new_prompt(&session_id.to_string());
        let request = acp::PromptRequest::new(session_id.clone(), blocks);
        let (id, reply) = self.begin("session/prompt", &request)?;
        self.shared.steering.started(session_id, id);
        self.receive(reply).await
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
        self.shared.steering.cancel(session_id);
        self.shared.incoming.cancel(&session_id.to_string());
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
        self.shared.fail_pending();
        if let Some(mut child) = self.child.lock().await.take() {
            let close = lock(&self.close_input).take();
            if let Some(close) = close {
                let _ = close.send(());
                if tokio::time::timeout(std::time::Duration::from_secs(8), child.wait())
                    .await
                    .is_ok()
                {
                    return;
                }
            }
            if let Some(pid) = child.id() {
                let _ = tokio::task::spawn_blocking(move || crate::tree::kill(pid)).await;
            }
            let _ = child.kill().await;
        }
    }

    async fn request<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
    ) -> Result<R, AcpError> {
        let (_, reply) = self.begin(method, params)?;
        self.receive(reply).await
    }

    fn begin<P: Serialize>(
        &self,
        method: &str,
        params: &P,
    ) -> Result<(u64, oneshot::Receiver<Reply>), AcpError> {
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
        Ok((id, receiver))
    }

    async fn receive<R: DeserializeOwned>(
        &self,
        receiver: oneshot::Receiver<Reply>,
    ) -> Result<R, AcpError> {
        let _in_flight = InFlight::new(&self.in_flight);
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
            shared.steering.finished(id);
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
            let mut gate = shared.incoming.bind(gate, &params);
            tokio::spawn(async move {
                let body =
                    match incoming::answer(&shared.provider, &mut gate, &method, params).await {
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
            let Some(params) = tasks::translate(params) else {
                return;
            };
            if let Ok(notification) = serde_json::from_value::<acp::SessionNotification>(params) {
                shared.incoming.observe(&notification);
                let _ = events.send(AgentEvent {
                    provider: shared.provider.clone(),
                    notification,
                });
            }
        }
        _ => {}
    }
}
