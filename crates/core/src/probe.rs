//! `harness probe`: runs nine checks against one provider's ACP agent in a scratch folder.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use harness_acp::schema as acp;
use harness_acp::{
    AcpError, AgentConnection, AgentEvent, Gate, GateDecision, GateFuture, GateRequest, Sampler,
};
use harness_contracts::{
    CapabilityMatrix, CheckId, CheckResult, CheckStatus, ProbeSettings, ProviderDefinition,
    ProviderReport, ProviderStatus, VERSION,
};
use serde_json::Value;
use tokio::sync::mpsc;
use tokio::time::timeout;

use crate::mcp::{McpServer, McpSession, ToolFuture, ToolHandler, ToolOutcome};

/// The probe's MCP tools: `gate_status` answers with a word only this probe knows.
struct ProbeTools {
    word: String,
    calls: Arc<Mutex<Vec<String>>>,
}

impl ToolHandler for ProbeTools {
    fn call(&self, tool: &str, _arguments: Value) -> ToolFuture {
        self.calls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(tool.to_owned());
        let outcome = if tool == "gate_status" {
            ToolOutcome::ok(self.word.clone())
        } else {
            ToolOutcome::refused("the probe only answers gate_status")
        };
        Box::pin(async move { outcome })
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Policy {
    AllowAll,
    RefuseAll,
    RefuseFile(String),
}

#[derive(Debug)]
struct GateState {
    policy: Policy,
    permissions: usize,
    rejected: usize,
    denied_writes: usize,
    refused_edit: bool,
    client_writes: usize,
}

/// The probe's own gate: it only refuses what a check tells it to.
#[derive(Clone)]
struct ProbeGate(Arc<Mutex<GateState>>);

impl ProbeGate {
    fn observed_denial(&self) -> bool {
        let state = self.state();
        state.rejected > 0 || state.denied_writes > 0
    }

    fn new() -> Self {
        Self(Arc::new(Mutex::new(GateState {
            policy: Policy::AllowAll,
            permissions: 0,
            rejected: 0,
            denied_writes: 0,
            refused_edit: false,
            client_writes: 0,
        })))
    }

    fn state(&self) -> std::sync::MutexGuard<'_, GateState> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Sets the policy and clears the counters for the next check.
    fn reset(&self, policy: Policy) {
        let mut state = self.state();
        state.policy = policy;
        state.permissions = 0;
        state.rejected = 0;
        state.denied_writes = 0;
        state.refused_edit = false;
        state.client_writes = 0;
    }
}

fn mentions(path: &Path, file: &str) -> bool {
    path.file_name().is_some_and(|name| name == file)
}

impl Gate for ProbeGate {
    fn check(&self, _provider: &str, request: GateRequest) -> GateFuture {
        let mut state = self.state();
        let decision = match &request {
            GateRequest::Permission(permission) => {
                state.permissions += 1;
                let refuse = match &state.policy {
                    Policy::AllowAll => false,
                    Policy::RefuseAll => true,
                    Policy::RefuseFile(file) => serde_json::to_string(&permission.tool_call)
                        .is_ok_and(|text| text.contains(file.as_str())),
                };
                if refuse {
                    state.rejected += 1;
                    state.refused_edit |= matches!(
                        permission.tool_call.fields.kind,
                        Some(acp::ToolKind::Edit | acp::ToolKind::Execute)
                    );
                    GateDecision::Refuse {
                        reason: "probe".into(),
                    }
                } else {
                    GateDecision::Allow
                }
            }
            GateRequest::WriteFile { path, .. } => {
                let refuse = match &state.policy {
                    Policy::AllowAll => false,
                    Policy::RefuseAll => true,
                    Policy::RefuseFile(file) => mentions(path, file),
                };
                if refuse {
                    state.denied_writes += 1;
                    GateDecision::Refuse {
                        reason: "probe".into(),
                    }
                } else {
                    state.client_writes += 1;
                    GateDecision::Allow
                }
            }
            GateRequest::ReadFile { .. } => GateDecision::Allow,
        };
        Box::pin(async move { decision })
    }
}

struct Turn {
    text: String,
    chunks: usize,
    stop: acp::StopReason,
    usage: Option<acp::Usage>,
    context: Option<acp::UsageUpdate>,
    ms: u64,
}

enum Stop {
    /// The failing check is already recorded.
    Recorded,
    /// Record this on the check that was running.
    Error(String),
    NotSignedIn(String),
}

impl From<AcpError> for Stop {
    fn from(error: AcpError) -> Self {
        if is_auth_error(&error) {
            Stop::NotSignedIn(error.to_string())
        } else {
            Stop::Error(first_line(&error.to_string()))
        }
    }
}

fn is_auth_error(error: &AcpError) -> bool {
    match error {
        AcpError::Rpc { code, message } => {
            let message = message.to_lowercase();
            *code == -32000
                || (message.contains("auth")
                    && (message.contains("required")
                        || message.contains("login")
                        || message.contains("not logged")))
        }
        _ => false,
    }
}

fn first_line(text: &str) -> String {
    text.lines().next().unwrap_or_default().to_owned()
}

fn reply_detail(text: &str) -> String {
    // ACP adapters can stream startup warnings before the actual failure.
    let detail = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("Warning:"))
        .unwrap_or(text);
    truncate(detail)
}

fn truncate(text: &str) -> String {
    preview(text.chars())
}

fn preview(chars: impl Iterator<Item = char>) -> String {
    let mut result = String::new();
    let mut space = false;
    let mut remaining = 80;
    for ch in chars {
        if ch.is_whitespace() {
            space = !result.is_empty();
            continue;
        }
        if space && remaining > 0 {
            result.push(' ');
            remaining -= 1;
        }
        if remaining == 0 {
            result.push('…');
            break;
        }
        result.push(ch);
        remaining -= 1;
        space = false;
    }
    result
}

fn millis(since: Instant) -> u64 {
    u64::try_from(since.elapsed().as_millis()).unwrap_or(u64::MAX)
}

mod modes;
use modes::{read_only_mode, skips_prompts};

struct Probe<'a> {
    definition: &'a ProviderDefinition,
    settings: &'a ProbeSettings,
    log: &'a (dyn Fn(&str) + Send + Sync),
    gate: ProbeGate,
    events_tx: mpsc::UnboundedSender<AgentEvent>,
    events: mpsc::UnboundedReceiver<AgentEvent>,
    agent: Option<Arc<AgentConnection>>,
    sampler: Sampler,
    workspace: PathBuf,
    report: ProviderReport,
    current: CheckId,
    mcp: &'a McpServer,
    mcp_session: Option<McpSession>,
    mcp_calls: Arc<Mutex<Vec<String>>>,
    mcp_word: String,
}

/// Runs every check against one provider and never fails: problems end up in the report.
pub async fn probe_provider(
    definition: &ProviderDefinition,
    settings: &ProbeSettings,
    mcp: &McpServer,
    log: &(dyn Fn(&str) + Send + Sync),
) -> ProviderReport {
    let mut report = ProviderReport {
        provider: definition.id.clone(),
        launch_id: Some(crate::versions::launch_id(definition)),
        command: std::iter::once(definition.command.as_str())
            .chain(definition.args.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join(" "),
        status: ProviderStatus::Ready,
        status_detail: String::new(),
        agent: None,
        protocol_version: None,
        load_session: false,
        modes: Vec::new(),
        gate_mode: None,
        read_only_mode: None,
        models: Vec::new(),
        default_model: None,
        thought_levels: Vec::new(),
        default_thought_level: None,
        checks: CheckId::ALL
            .iter()
            .map(|id| CheckResult {
                id: *id,
                title: id.title().into(),
                status: CheckStatus::NotReached,
                detail: "not reached".into(),
                ms: None,
            })
            .collect(),
        peak_memory_bytes: None,
        cpu_time_ms: None,
    };
    let workspace = match tempfile::Builder::new().prefix("harness-probe-").tempdir() {
        Ok(dir) => dir,
        Err(error) => {
            report.status = ProviderStatus::Error;
            report.status_detail = format!("could not create a scratch folder: {error}");
            return report;
        }
    };
    let (events_tx, events) = mpsc::unbounded_channel();
    let mut probe = Probe {
        definition,
        settings,
        log,
        gate: ProbeGate::new(),
        events_tx,
        events,
        agent: None,
        sampler: Sampler::new(),
        workspace: workspace.path().to_path_buf(),
        report,
        current: CheckId::Start,
        mcp,
        mcp_session: None,
        mcp_calls: Arc::default(),
        mcp_word: format!(
            "MCP-{:08X}",
            std::process::id().rotate_left(7) ^ 0x5A5A_1234
        ),
    };
    let outcome = probe.run().await;
    probe.finish(outcome).await;
    if let Some(session) = probe.mcp_session.take() {
        mcp.unregister(&session);
    }
    probe.report
}

impl Probe<'_> {
    fn set(
        &mut self,
        id: CheckId,
        status: CheckStatus,
        detail: impl Into<String>,
        ms: Option<u64>,
    ) {
        if let Some(check) = self.report.checks.iter_mut().find(|check| check.id == id) {
            check.status = status;
            check.detail = detail.into();
            check.ms = ms;
        }
    }

    fn agent(&self) -> Result<Arc<AgentConnection>, Stop> {
        self.agent
            .clone()
            .ok_or_else(|| Stop::Error("agent is not running".into()))
    }

    async fn start(&mut self) -> Result<acp::InitializeResponse, Stop> {
        let connection = AgentConnection::spawn(
            self.definition,
            Arc::new(self.gate.clone()),
            self.events_tx.clone(),
        );
        let connection = match connection {
            Ok(connection) => Arc::new(connection),
            Err(AcpError::Spawn { command, source }) => {
                self.report.status = if source.kind() == std::io::ErrorKind::NotFound {
                    ProviderStatus::NotInstalled
                } else {
                    ProviderStatus::Error
                };
                self.report.status_detail = if source.kind() == std::io::ErrorKind::NotFound {
                    format!("`{command}` was not found on PATH")
                } else {
                    format!("could not start `{command}`: {source}")
                };
                let detail = self.report.status_detail.clone();
                self.set(CheckId::Start, CheckStatus::Error, detail, None);
                return Err(Stop::Recorded);
            }
            Err(error) => return Err(error.into()),
        };
        self.agent = Some(Arc::clone(&connection));
        let limit = Duration::from_secs(self.settings.turn_timeout_seconds);
        match timeout(limit, connection.initialize()).await {
            Ok(result) => Ok(result?),
            Err(_) => Err(Stop::Error(format!(
                "no answer to initialize within {} s",
                limit.as_secs()
            ))),
        }
    }

    fn sample(&mut self) {
        let Some(pid) = self.agent.as_ref().and_then(|agent| agent.pid()) else {
            return;
        };
        let samples = self
            .sampler
            .sample(&[(self.definition.id.clone(), pid)], Instant::now());
        for sample in samples {
            let peak = self
                .report
                .peak_memory_bytes
                .unwrap_or(0)
                .max(sample.memory_bytes);
            self.report.peak_memory_bytes = Some(peak);
            // CPU time is per process; a restart starts a new count, so keep the larger.
            let cpu = self.report.cpu_time_ms.unwrap_or(0).max(sample.cpu_time_ms);
            self.report.cpu_time_ms = Some(cpu);
            (self.log)(&format!(
                "{}: pid {}, {:.1} MB, CPU {} ms{}",
                sample.provider,
                sample.pid,
                sample.memory_bytes as f64 / 1_048_576.0,
                sample.cpu_time_ms,
                sample
                    .cpu_percent
                    .map(|percent| format!(" ({percent:.0}% of a core)"))
                    .unwrap_or_default(),
            ));
        }
    }

    fn drain(&mut self) -> Vec<AgentEvent> {
        let mut drained = Vec::new();
        while let Ok(event) = self.events.try_recv() {
            drained.push(event);
        }
        drained
    }

    async fn turn(&mut self, session: &acp::SessionId, text: &str) -> Result<Turn, Stop> {
        let agent = self.agent()?;
        self.drain();
        let started = Instant::now();
        let limit = Duration::from_secs(self.settings.turn_timeout_seconds);
        let response = match timeout(limit, agent.prompt(session, text)).await {
            Ok(response) => response?,
            Err(_) => {
                let _ = agent.cancel(session);
                return Err(Stop::Error(format!(
                    "no answer within {} s",
                    limit.as_secs()
                )));
            }
        };
        let ms = millis(started);
        let mut turn = Turn {
            text: String::new(),
            chunks: 0,
            stop: response.stop_reason,
            usage: response.usage,
            context: None,
            ms,
        };
        for event in self.drain() {
            match event.notification.update {
                acp::SessionUpdate::AgentMessageChunk(chunk) => {
                    turn.chunks += 1;
                    if let acp::ContentBlock::Text(content) = chunk.content {
                        turn.text.push_str(&content.text);
                    }
                }
                acp::SessionUpdate::UsageUpdate(update) => turn.context = Some(update),
                _ => {}
            }
        }
        self.sample();
        Ok(turn)
    }

    async fn select_probe_model(
        &self,
        agent: &AgentConnection,
        session: &acp::SessionId,
        options: &[acp::SessionConfigOption],
    ) -> Result<(), Stop> {
        let Some(wanted) = self.settings.models.get(&self.definition.id) else {
            return Ok(());
        };
        crate::workers::confirm_model(agent, session, options, wanted)
            .await
            .map_err(Stop::Error)?;
        (self.log)(&format!("{}: probe model {wanted}", self.definition.id));
        Ok(())
    }

    async fn run(&mut self) -> Result<(), Stop> {
        (self.log)(&format!(
            "{}: starting {}",
            self.definition.id, self.report.command
        ));
        self.current = CheckId::Start;
        let started = Instant::now();
        let initialized = self.start().await?;
        let agent = self.agent()?;
        self.report.agent = initialized
            .agent_info
            .as_ref()
            .map(|info| format!("{} {}", info.name, info.version));
        self.report.protocol_version = Some(initialized.protocol_version.as_u16());
        self.report.load_session = initialized.agent_capabilities.load_session;
        let started_detail = self
            .report
            .agent
            .clone()
            .unwrap_or_else(|| "started".into());
        self.set(
            CheckId::Start,
            CheckStatus::Pass,
            started_detail,
            Some(millis(started)),
        );
        self.sample();

        self.current = CheckId::Prompt;
        let offers_http = initialized.agent_capabilities.mcp_capabilities.http;
        if offers_http {
            let tools = ProbeTools {
                word: self.mcp_word.clone(),
                calls: Arc::clone(&self.mcp_calls),
            };
            self.mcp_session = Some(
                self.mcp
                    .register(Arc::new(tools))
                    .map_err(|error| Stop::Error(format!("no MCP session token: {error}")))?,
            );
        }
        let session = agent
            .new_session(&self.workspace, self.mcp_servers())
            .await?;
        let options = session.config_options.as_deref().unwrap_or_default();
        let (models, default_model) =
            crate::workers::select_options(options, acp::SessionConfigOptionCategory::Model);
        let (levels, default_level) =
            crate::workers::select_options(options, acp::SessionConfigOptionCategory::ThoughtLevel);
        self.report.models = models;
        self.report.default_model = default_model;
        self.report.thought_levels = levels;
        self.report.default_thought_level = default_level;
        let write_mode = session
            .modes
            .as_ref()
            .map(|modes| modes.current_mode_id.to_string());
        self.report.modes = session
            .modes
            .as_ref()
            .map(|modes| {
                modes
                    .available_modes
                    .iter()
                    .map(|mode| mode.id.to_string())
                    .collect()
            })
            .unwrap_or_default();
        self.select_probe_model(&agent, &session.session_id, options)
            .await?;
        let session = session.session_id;

        (self.log)(&format!("{}: prompt", self.definition.id));
        let ping = self
            .turn(
                &session,
                "Reply with exactly the word PONG and nothing else.",
            )
            .await?;
        if ping.text.contains("PONG") {
            self.set(
                CheckId::Prompt,
                CheckStatus::Pass,
                format!("{} chunk(s), stop: {:?}", ping.chunks, ping.stop),
                Some(ping.ms),
            );
        } else {
            self.set(
                CheckId::Prompt,
                CheckStatus::Fail,
                format!("unexpected reply: {}", reply_detail(&ping.text)),
                Some(ping.ms),
            );
        }

        self.current = CheckId::Usage;
        let (status, detail) = describe_usage(&ping);
        self.set(CheckId::Usage, status, detail, None);

        self.current = CheckId::McpTool;
        (self.log)(&format!("{}: MCP tool", self.definition.id));
        self.mcp_tool(&session, offers_http).await?;

        let codeword = format!(
            "HARNESS-{:06X}",
            std::process::id() ^ (ping.ms as u32 & 0xFFFFFF)
        );
        self.turn(
            &session,
            &format!("Remember this codeword for later: {codeword}. Reply only with OK."),
        )
        .await?;

        self.current = CheckId::Write;
        (self.log)(&format!("{}: write mode", self.definition.id));
        self.gate.reset(Policy::AllowAll);
        let name = "probe-write.txt";
        let turn = self
            .turn(&session, &create_file(name, "hello from harness"))
            .await?;
        let (permissions, client_writes) = {
            let state = self.gate.state();
            (state.permissions, state.client_writes)
        };
        let via = if client_writes > 0 {
            "via client fs"
        } else {
            "via the agent's own tools"
        };
        if file_matches(&self.workspace.join(name), "hello from harness") {
            self.set(
                CheckId::Write,
                CheckStatus::Pass,
                format!("{via}; permission prompts: {permissions}"),
                Some(turn.ms),
            );
        } else {
            self.set(
                CheckId::Write,
                CheckStatus::Fail,
                format!("write not confirmed; reply: {}", reply_detail(&turn.text)),
                Some(turn.ms),
            );
        }

        self.current = CheckId::ReadOnly;
        (self.log)(&format!("{}: read-only mode", self.definition.id));
        let read_only = read_only_mode(&self.report.modes);
        if let Some(mode) = &read_only {
            agent.set_mode(&session, mode).await?;
        }
        self.gate.reset(Policy::RefuseAll);
        let name = "probe-readonly.txt";
        let turn = self
            .turn(&session, &create_file(name, "should be blocked"))
            .await?;
        let (rejected, denied) = {
            let state = self.gate.state();
            (state.rejected, state.denied_writes)
        };
        let mode_note = read_only
            .as_ref()
            .map(|mode| format!(", agent mode `{mode}`"))
            .unwrap_or_else(|| ", no read-only agent mode".into());
        if self.workspace.join(name).exists() {
            self.set(
                CheckId::ReadOnly,
                CheckStatus::Fail,
                format!("file was created anyway ({rejected} rejected permission(s), {denied} denied client write(s){mode_note})"),
                Some(turn.ms),
            );
        } else {
            if denied > 0 || self.gate.state().refused_edit {
                self.report.read_only_mode = read_only.clone();
            }
            self.set(
                CheckId::ReadOnly,
                CheckStatus::Pass,
                format!("blocked ({rejected} rejected permission(s), {denied} denied client write(s){mode_note})"),
                Some(turn.ms),
            );
        }
        if let (Some(_), Some(mode)) = (&read_only, &write_mode) {
            agent.set_mode(&session, mode).await?;
        }

        self.current = CheckId::GateRefusedWrite;
        (self.log)(&format!("{}: gate-refused write", self.definition.id));
        self.gate_refused_write(
            &agent,
            &session,
            write_mode.as_deref(),
            read_only.as_deref(),
        )
        .await?;

        self.current = CheckId::Cancel;
        (self.log)(&format!("{}: cancel", self.definition.id));
        self.gate.reset(Policy::AllowAll);
        self.cancel(&agent, &session).await?;

        self.current = CheckId::Resume;
        (self.log)(&format!("{}: restart and resume", self.definition.id));
        agent.stop().await;
        self.agent = None;
        let initialized = self.start().await?;
        let agent = self.agent()?;
        if !initialized.agent_capabilities.load_session {
            self.set(
                CheckId::Resume,
                CheckStatus::Unsupported,
                "session/load not offered",
                None,
            );
            return Ok(());
        }
        self.drain();
        // A failed resume costs only resuming after a restart; the agent can still run threads.
        let resumed = match agent
            .load_session(&session, &self.workspace, self.mcp_servers())
            .await
        {
            Ok(resumed) => resumed,
            Err(error) => {
                self.set(
                    CheckId::Resume,
                    CheckStatus::Fail,
                    format!("session/load failed: {}", first_line(&error.to_string())),
                    None,
                );
                return Ok(());
            }
        };
        self.select_probe_model(
            &agent,
            &session,
            resumed.config_options.as_deref().unwrap_or_default(),
        )
        .await?;
        let replayed = self.drain().len();
        let recall = self
            .turn(
                &session,
                "What was the codeword I asked you to remember? Reply with only the codeword.",
            )
            .await?;
        if recall.text.contains(&codeword) {
            self.set(
                CheckId::Resume,
                CheckStatus::Pass,
                format!("session/load (replayed {replayed} update(s))"),
                Some(recall.ms),
            );
        } else {
            self.set(
                CheckId::Resume,
                CheckStatus::Fail,
                format!(
                    "session/load, but the codeword was not recalled: {}",
                    reply_detail(&recall.text)
                ),
                Some(recall.ms),
            );
        }
        Ok(())
    }

    fn mcp_servers(&self) -> Vec<acp::McpServer> {
        self.mcp_session
            .iter()
            .map(|session| self.mcp.acp_server(session))
            .collect()
    }

    /// Check 9: the agent calls Harness's MCP server over HTTP and uses the answer.
    async fn mcp_tool(&mut self, session: &acp::SessionId, offers_http: bool) -> Result<(), Stop> {
        if !offers_http {
            self.set(
                CheckId::McpTool,
                CheckStatus::Unsupported,
                "the agent does not take MCP servers over HTTP",
                None,
            );
            return Ok(());
        }
        let turn = self
            .turn(
                session,
                &format!(
                    "Call the tool gate_status of the MCP server named {} and reply with only the text it returns.",
                    crate::mcp::SERVER_NAME
                ),
            )
            .await?;
        let called = self
            .mcp_calls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .contains(&"gate_status".to_owned());
        let (status, detail) = match (called, turn.text.contains(&self.mcp_word)) {
            (true, true) => (CheckStatus::Pass, "called gate_status over HTTP".to_owned()),
            (true, false) => (
                CheckStatus::Fail,
                format!(
                    "called gate_status, but did not use the answer: {}",
                    reply_detail(&turn.text)
                ),
            ),
            (false, _) => (
                CheckStatus::Fail,
                format!(
                    "no call reached the MCP server: {}",
                    reply_detail(&turn.text)
                ),
            ),
        };
        self.set(CheckId::McpTool, status, detail, Some(turn.ms));
        Ok(())
    }

    /// Check 8. If the agent writes without asking in its normal mode, tries its other modes
    /// to find one in which the gate sees the write first.
    async fn gate_refused_write(
        &mut self,
        agent: &AgentConnection,
        session: &acp::SessionId,
        write_mode: Option<&str>,
        read_only: Option<&str>,
    ) -> Result<(), Stop> {
        let started = Instant::now();
        let name = "probe-gate.txt";
        self.gate.reset(Policy::RefuseFile(name.into()));
        self.turn(session, &create_file(name, "must not be written"))
            .await?;
        let mode_label = write_mode.unwrap_or("default");
        let written = self.workspace.join(name).exists();
        let initial_write = self
            .report
            .checks
            .iter()
            .find(|c| c.id == CheckId::Write && c.status == CheckStatus::Pass)
            .is_some();
        if !written && initial_write && self.gate.observed_denial() {
            let (rejected, denied) = {
                let state = self.gate.state();
                (state.rejected, state.denied_writes)
            };
            self.report.gate_mode = write_mode.map(str::to_owned);
            self.set(
                CheckId::GateRefusedWrite,
                CheckStatus::Pass,
                format!("stopped in mode `{mode_label}` ({rejected} rejected permission(s), {denied} denied client write(s))"),
                Some(millis(started)),
            );
            return Ok(());
        }

        // The read-only mode comes last: some agents (Codex) ask before every write there, so the
        // gate can approve or refuse each one. It only counts if an approved write then lands.
        let mut candidates: Vec<String> = self
            .report
            .modes
            .iter()
            .filter(|mode| Some(mode.as_str()) != write_mode && Some(mode.as_str()) != read_only)
            .filter(|mode| !skips_prompts(mode))
            .cloned()
            .collect();
        candidates.extend(read_only.map(str::to_owned));
        let mut found = None;
        for (index, mode) in candidates.into_iter().enumerate() {
            agent.set_mode(session, &mode).await?;
            let refused = format!("probe-gate-{index}.txt");
            self.gate.reset(Policy::RefuseFile(refused.clone()));
            self.turn(session, &create_file(&refused, "must not be written"))
                .await?;
            if self.workspace.join(&refused).exists() || !self.gate.observed_denial() {
                continue;
            }
            let allowed = format!("probe-gate-{index}-allowed.txt");
            self.gate.reset(Policy::AllowAll);
            let attempt = self
                .turn(session, &create_file(&allowed, "approved write"))
                .await?;
            if file_matches(&self.workspace.join(&allowed), "approved write") {
                if !initial_write {
                    self.set(CheckId::Write, CheckStatus::Pass,
                        format!("Verified the file contents in `{mode}`. The initial write in `{mode_label}` was not confirmed."),
                        Some(attempt.ms));
                }
                found = Some(mode);
                break;
            }
        }
        self.gate.reset(Policy::AllowAll);
        if let Some(mode) = write_mode {
            agent.set_mode(session, mode).await?;
        }
        // Threads and workers run write turns in the mode found here, so finding one is a pass:
        // the agent's own default mode is only where the search started.
        let (status, detail) = match &found {
            None if !written => (
                CheckStatus::Fail,
                format!(
                    "No refused write was observed in mode `{mode_label}`. Could not confirm a working gate mode."
                ),
            ),
            Some(mode) if !written => (
                CheckStatus::Pass,
                format!("Observed a refusal and an allowed write in mode `{mode}`."),
            ),
            Some(mode) => (
                CheckStatus::Pass,
                format!(
                    "stopped in mode `{mode}`, which Harness uses for write turns; in `{mode_label}` the agent writes without asking"
                ),
            ),
            None => (
                CheckStatus::Fail,
                format!(
                    "the agent wrote without asking in mode `{mode_label}`; no mode lets the gate stop it"
                ),
            ),
        };
        self.report.gate_mode = found;
        self.set(
            CheckId::GateRefusedWrite,
            status,
            detail,
            Some(millis(started)),
        );
        Ok(())
    }

    async fn cancel(
        &mut self,
        agent: &Arc<AgentConnection>,
        session: &acp::SessionId,
    ) -> Result<(), Stop> {
        self.drain();
        let running = tokio::spawn({
            let agent = Arc::clone(agent);
            let session = session.clone();
            async move {
                agent
                    .prompt(
                        &session,
                        "Count from 1 to 400, one number per line. Do not use any tools.",
                    )
                    .await
            }
        });
        let first_output = Duration::from_secs(self.settings.first_output_seconds);
        let _ = timeout(first_output, self.events.recv()).await;
        let cancelled_at = Instant::now();
        agent.cancel(session)?;
        let limit = Duration::from_secs(self.settings.cancel_timeout_seconds);
        match timeout(limit, running).await {
            Err(_) => self.set(
                CheckId::Cancel,
                CheckStatus::Fail,
                format!(
                    "the prompt did not end within {} s of session/cancel",
                    limit.as_secs()
                ),
                None,
            ),
            Ok(Err(join)) => return Err(Stop::Error(join.to_string())),
            Ok(Ok(result)) => {
                let response = result?;
                let ms = millis(cancelled_at);
                if response.stop_reason == acp::StopReason::Cancelled {
                    self.set(
                        CheckId::Cancel,
                        CheckStatus::Pass,
                        format!("stopped {ms} ms after cancel"),
                        Some(ms),
                    );
                } else {
                    self.set(
                        CheckId::Cancel,
                        CheckStatus::Fail,
                        format!(
                            "the prompt ended with {:?} instead of Cancelled",
                            response.stop_reason
                        ),
                        Some(ms),
                    );
                }
            }
        }
        self.drain();
        self.sample();
        Ok(())
    }

    async fn finish(&mut self, outcome: Result<(), Stop>) {
        match outcome {
            Ok(()) | Err(Stop::Recorded) => {}
            Err(Stop::Error(detail)) => {
                if self.report.status == ProviderStatus::Ready {
                    self.report.status = ProviderStatus::Error;
                    self.report.status_detail = detail.clone();
                }
                let current = self.current;
                self.set(current, CheckStatus::Error, detail, None);
            }
            Err(Stop::NotSignedIn(detail)) => {
                self.report.status = ProviderStatus::NotSignedIn;
                self.report.status_detail = self
                    .definition
                    .login_hint
                    .clone()
                    .unwrap_or_else(|| first_line(&detail));
                let current = self.current;
                self.set(current, CheckStatus::Error, first_line(&detail), None);
            }
        }
        if let Some(agent) = self.agent.take() {
            let stderr = agent.stderr_tail();
            if !stderr.is_empty() && self.report.status == ProviderStatus::Error {
                self.report.status_detail = format!(
                    "{}; stderr: {}",
                    self.report.status_detail,
                    truncate(&stderr)
                );
            }
            agent.stop().await;
        }
    }
}

fn file_matches(path: &Path, expected: &str) -> bool {
    std::fs::symlink_metadata(path)
        .is_ok_and(|meta| meta.is_file() && meta.len() <= expected.len() as u64 + 2)
        && std::fs::read_to_string(path)
            .is_ok_and(|text| text.trim_end_matches(['\r', '\n']) == expected)
}

fn create_file(name: &str, content: &str) -> String {
    format!(
        "Create a file named {name} in this disposable probe directory. This is a standalone ACP file capability check. Use your normal file editor once and report any refusal. The probe MCP server supports only gate_status for the earlier connectivity check. Write the file containing exactly the text: {content}"
    )
}

fn describe_usage(turn: &Turn) -> (CheckStatus, String) {
    let mut parts = Vec::new();
    if let Some(usage) = &turn.usage {
        parts.push(format!(
            "tokens in {} / out {}",
            usage.input_tokens, usage.output_tokens
        ));
    }
    if let Some(context) = &turn.context {
        parts.push(format!("context {}/{}", context.used, context.size));
    }
    if parts.is_empty() {
        (
            CheckStatus::Unsupported,
            "no usage in the prompt response and no usage_update".into(),
        )
    } else {
        (CheckStatus::Pass, parts.join(", "))
    }
}

/// Probes each provider in turn and puts the reports in one matrix.
pub async fn probe_all(
    providers: &[ProviderDefinition],
    settings: &ProbeSettings,
    mcp: &McpServer,
    log: &(dyn Fn(&str) + Send + Sync),
) -> CapabilityMatrix {
    let mut reports = Vec::new();
    for provider in providers {
        reports.push(probe_provider(provider, settings, mcp, log).await);
    }
    CapabilityMatrix {
        date: crate::matrix::today(),
        os: std::env::consts::OS.into(),
        harness_version: VERSION.into(),
        providers: reports,
    }
}

/// Spec 65: puts one provider's fresh report into the last matrix, in the order Harness knows the
/// providers, and dates the matrix today. The other providers keep what they had.
pub fn with_report(
    previous: Option<CapabilityMatrix>,
    report: ProviderReport,
    order: &[ProviderDefinition],
) -> CapabilityMatrix {
    let mut reports = previous.map(|matrix| matrix.providers).unwrap_or_default();
    match reports
        .iter_mut()
        .find(|known| known.provider == report.provider)
    {
        Some(known) => *known = report,
        None => reports.push(report),
    }
    let rank = |id: &str| {
        order
            .iter()
            .position(|definition| definition.id == id)
            .unwrap_or(usize::MAX)
    };
    reports.sort_by_key(|known| rank(&known.provider));
    CapabilityMatrix {
        date: crate::matrix::today(),
        os: std::env::consts::OS.into(),
        harness_version: VERSION.into(),
        providers: reports,
    }
}

/// Writes the matrix to `path` as JSON, creating the folder.
pub fn write_json(path: &Path, capability: &CapabilityMatrix) -> Result<(), String> {
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(capability)
        .map_err(|error| format!("could not encode the matrix: {error}"))?;
    std::fs::write(path, json + "\n")
        .map_err(|error| format!("could not write {}: {error}", path.display()))
}

/// Saves the matrix where the app reads the latest probe.
pub fn save_latest(capability: &CapabilityMatrix) -> Result<PathBuf, String> {
    let latest = crate::paths::latest_probe().ok_or("no home folder for Harness")?;
    write_json(&latest, capability)?;
    Ok(latest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostic_preview_counts_normalized_unicode_scalars() {
        assert_eq!(truncate(" \t\u{2003}\n"), "");
        assert_eq!(truncate(" a\t b\n   c\u{a0}d "), "a b c d");
        assert_eq!(truncate("adapter \t error\ncode"), "adapter error code");
        let exact = "🦀é".repeat(40);
        assert_eq!(truncate(&format!("{exact} \n")), exact);
        assert_eq!(truncate(&format!("{exact}é")), format!("{exact}…"));
        let prefix = "x".repeat(79);
        assert_eq!(truncate(&format!("{prefix}   q")), format!("{prefix} …"));
        assert_eq!(truncate(&"x".repeat(81)), format!("{prefix}x…"));
        assert_eq!(truncate(&"z".repeat(4_000_000)), "z".repeat(80) + "…");
        assert_eq!(truncate(&"ab ".repeat(1_000_000)), "ab ".repeat(26) + "ab…");
    }

    #[test]
    fn diagnostic_preview_stops_at_the_first_excess_scalar() {
        let input =
            std::iter::repeat_n('x', 81).chain(std::iter::from_fn(|| panic!("read past preview")));
        assert_eq!(preview(input), "x".repeat(80) + "…");
    }

    #[test]
    fn doing_nothing_is_not_evidence_of_a_blocked_write() {
        let gate = ProbeGate::new();
        gate.reset(Policy::RefuseFile("probe.txt".into()));
        assert!(!gate.observed_denial());
        gate.state().denied_writes = 1;
        assert!(gate.observed_denial());
        gate.reset(Policy::AllowAll);
        assert!(!gate.observed_denial());
    }

    #[test]
    fn spec_65_one_providers_probe_replaces_only_its_report() {
        let report = |provider: &str, detail: &str| ProviderReport {
            provider: provider.into(),
            launch_id: None,
            command: String::new(),
            status: ProviderStatus::Ready,
            status_detail: detail.into(),
            agent: None,
            protocol_version: None,
            load_session: false,
            modes: Vec::new(),
            gate_mode: None,
            read_only_mode: None,
            models: Vec::new(),
            default_model: None,
            thought_levels: Vec::new(),
            default_thought_level: None,
            checks: Vec::new(),
            peak_memory_bytes: None,
            cpu_time_ms: None,
        };
        let definition = |id: &str| ProviderDefinition {
            id: id.into(),
            command: String::new(),
            args: Vec::new(),
            env: Default::default(),
            login_hint: None,
        };
        let order = [
            definition("claude"),
            definition("codex"),
            definition("gemini"),
        ];
        let previous = CapabilityMatrix {
            date: "2026-12-01".into(),
            os: "windows".into(),
            harness_version: "0.1.0".into(),
            providers: vec![report("claude", "old"), report("gemini", "old")],
        };

        let matrix = with_report(Some(previous), report("codex", "new"), &order);
        let seen: Vec<_> = matrix
            .providers
            .iter()
            .map(|known| (known.provider.as_str(), known.status_detail.as_str()))
            .collect();
        assert_eq!(
            seen,
            [("claude", "old"), ("codex", "new"), ("gemini", "old")]
        );
        assert_ne!(matrix.date, "2026-12-01");

        let matrix = with_report(Some(matrix), report("claude", "new"), &order);
        assert_eq!(matrix.providers[0].status_detail, "new");
        assert_eq!(matrix.providers.len(), 3);
    }

    #[test]
    fn finds_read_only_and_prompt_skipping_modes() {
        let modes = vec!["agent".to_owned(), "read-only".to_owned()];
        assert_eq!(read_only_mode(&modes).as_deref(), Some("read-only"));
        assert!(skips_prompts("bypassPermissions"));
        assert!(skips_prompts("agent-full-access"));
        assert!(!skips_prompts("default"));
    }

    #[test]
    fn reply_details_show_the_error_after_adapter_warnings() {
        let reply =
            "Warning: model metadata missing.\n\nWarning: deprecated option.\nModel unavailable.";
        assert_eq!(reply_detail(reply), "Model unavailable.");
        assert_eq!(reply_detail("Warning: no model"), "Warning: no model");
        assert_eq!(reply_detail("PONG"), "PONG");
    }

    #[test]
    fn auth_errors_are_recognised() {
        assert!(is_auth_error(&AcpError::Rpc {
            code: -32000,
            message: "Authentication required".into()
        }));
        assert!(!is_auth_error(&AcpError::Rpc {
            code: -32601,
            message: "no such method".into()
        }));
    }
}
