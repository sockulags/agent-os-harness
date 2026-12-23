//! `harness probe`: runs capability checks against one provider's ACP agent in a scratch folder.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use harness_acp::schema as acp;
use harness_acp::{AcpError, AgentConnection, AgentEvent, Sampler};
use harness_contracts::{
    CapabilityMatrix, CheckId, CheckResult, CheckStatus, ProbeSettings, ProviderDefinition,
    ProviderReport, ProviderStatus, VERSION,
};
use serde_json::Value;
use tokio::sync::mpsc;
use tokio::time::timeout;

use crate::mcp::{McpServer, McpSession, ToolFuture, ToolHandler, ToolOutcome};

mod tools;
use tools::ProbeTools;
mod checks;
mod gate;
mod gemini;
mod refusal;
mod report;
pub use report::{probe_all, save_latest, with_report, write_json};
mod text;
use gate::{Policy, ProbeGate};
use text::{first_line, reply_detail, truncate};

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
        checks: CheckId::for_provider(harness_acp::is_antigravity(definition))
            .map(|id| CheckResult {
                id,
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

    fn passed(&self, id: CheckId) -> bool {
        self.report
            .checks
            .iter()
            .any(|check| check.id == id && check.status == CheckStatus::Pass)
    }

    fn agent(&self) -> Result<Arc<AgentConnection>, Stop> {
        self.agent
            .clone()
            .ok_or_else(|| Stop::Error("agent is not running".into()))
    }

    async fn start(&mut self) -> Result<acp::InitializeResponse, Stop> {
        let connection = AgentConnection::spawn_for(
            self.definition,
            Arc::new(self.gate.clone()),
            self.events_tx.clone(),
            Some(&self.workspace),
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
                    if harness_acp::is_antigravity(self.definition) {
                        crate::antigravity::INSTALL_HINT.to_owned()
                    } else {
                        format!("`{command}` was not found on PATH")
                    }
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
                acp::SessionUpdate::CurrentModeUpdate(mode)
                    if harness_acp::is_antigravity(self.definition) =>
                {
                    let wanted = if self.current == CheckId::ReadOnly {
                        read_only_mode(&self.report.modes)
                    } else {
                        Some("default".into())
                    };
                    if wanted.as_deref() != Some(mode.current_mode_id.0.as_ref()) {
                        return Err(Stop::Error("Gemini changed permission mode during the probe. Check Antigravity permissions.".into()));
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

    fn mcp_servers(&self) -> Vec<acp::McpServer> {
        self.mcp_session
            .iter()
            .map(|session| self.mcp.acp_server(session))
            .collect()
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
                self.report.status_detail = if harness_acp::is_antigravity(self.definition) {
                    crate::antigravity::login_help(self.definition, self.report.agent.as_deref())
                        .await
                } else {
                    self.definition
                        .login_hint
                        .clone()
                        .unwrap_or_else(|| first_line(&detail))
                };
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

#[cfg(test)]
mod tests;
