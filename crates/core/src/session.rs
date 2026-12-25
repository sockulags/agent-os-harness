//! Main ACP session and ledger for one thread. Shared skills are read on demand.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use harness_acp::schema as acp;
use harness_acp::{AcpError, AgentConnection, AgentEvent};
use harness_contracts::{
    CapabilityMatrix, CheckId, CheckStatus, LedgerEntry, LiveText, MainAgentChoice, McpTarget,
    MediaFile, MediaGroup, PlaybookCommand, ProviderDefinition, ProviderPicker, ProviderStatus,
    RunPhase, RunRecord, RunState, SettingScope, Settings, ThreadChoice, ThreadEvent, ThreadView,
    WorkerState,
};
use tokio::sync::{mpsc, oneshot};

use crate::checks::Checks;
use crate::ledger::{LedgerError, Thread, ThreadStore};
use crate::mcp::{McpServer, McpSession, SERVER_NAME, ToolFuture, ToolHandler, ToolOutcome};
use crate::run_gate::{
    AskFuture, Asker, CardRequest, PLAN_RUN, Recorder, RunConfig, RunGate, RunHub, TurnCheck,
    evidence_dir,
};
use crate::settings_change::{ChangeRequest, SettingsFiles};
use crate::workers::{WorkerContext, Workers};
use serde_json::Value;

#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    #[error("The legacy workflow requires a configured Agent OS installation.")]
    NoAgentOs,
    #[error("{0}")]
    AgentOs(String),
    #[error("no provider named `{0}`")]
    UnknownProvider(String),
    #[error("{provider} cannot be the main agent: {reason}")]
    NotPickable { provider: String, reason: String },
    #[error(transparent)]
    Ledger(#[from] LedgerError),
    #[error(transparent)]
    Acp(#[from] AcpError),
    #[error("{0}")]
    Gate(String),
    #[error("{0}")]
    Checkout(String),
    #[error("{0}")]
    Settings(String),
    #[error("could not prepare the thread: {0}")]
    Io(#[from] std::io::Error),
}

mod messages;
mod selection;
pub use messages::thread_messages;

mod handover;
use handover::handover;

/// Spec 73: how full the main agent's context is now, from the ledger: the latest report
/// since its session last started afresh.
pub fn context_now(entries: &[LedgerEntry]) -> Option<(u64, u64)> {
    for entry in entries.iter().rev().filter(|entry| entry.worker.is_none()) {
        match &entry.event {
            ThreadEvent::Context { used, size } => return Some((*used, *size)),
            ThreadEvent::Compacted { .. } | ThreadEvent::MainAgentChanged { .. } => return None,
            _ => {}
        }
    }
    None
}

mod legacy;
pub use legacy::{expand_command, playbook_commands};

/// Spec 71: the report of a worker that was running when Harness closed.
pub const ORPHAN_REPORT: &str = "Harness closed before it finished";

mod snapshot;
mod start;
pub use snapshot::{ledger_view, stored_view};

/// What every thread session shares.
#[derive(Clone)]
pub struct SessionDeps {
    /// Explicit compatibility adapter for clients hosting the pre-0.9 workflow.
    /// The desktop never selects this from saved settings or a skill installation.
    pub legacy_workflow: bool,
    /// The Harness home folder, usually `~/.harness`.
    pub home: PathBuf,
    pub settings: Settings,
    pub providers: Vec<ProviderDefinition>,
    /// The latest probe; a provider must have passed it to be the main agent.
    pub probe: Option<CapabilityMatrix>,
    pub mcp: Arc<McpServer>,
    /// Told the thread's id whenever its ledger grows, so a view can refresh.
    pub notify: Option<Notify>,
    /// Spec 69: told the words the main agent is writing, at most every
    /// `threads.liveRefreshMs`, before they reach the ledger.
    pub live: Option<LiveNotify>,
}

pub type Notify = Arc<dyn Fn(&str) + Send + Sync>;
pub type LiveNotify = Arc<dyn Fn(&str, &LiveText) + Send + Sync>;
/// Spec 69: the words on their way, readable while the turn holds the session.
pub type LiveSlot = Arc<Mutex<Option<LiveText>>>;

impl SessionDeps {
    pub fn store(&self) -> ThreadStore {
        ThreadStore::new(self.home.join("threads"))
    }

    fn provider(&self, id: &str) -> Result<ProviderDefinition, SessionError> {
        crate::settings::check_provider(&self.settings, id).map_err(SessionError::Settings)?;
        self.providers
            .iter()
            .find(|provider| provider.id == id)
            .cloned()
            .ok_or_else(|| SessionError::UnknownProvider(id.to_owned()))
    }
}

/// Spec 51: the user's Undo on a settings line in a thread. The line for the undo goes through
/// the open session's hub when the thread is open, so its view and next turn see it; otherwise
/// straight into the thread's ledger.
pub fn undo_setting(
    deps: &SessionDeps,
    thread: &str,
    change: u64,
    open: Option<&RunHub>,
) -> Result<harness_contracts::SettingChange, SessionError> {
    let undone = SettingsFiles::new(&deps.home)
        .undo(change, Some(thread.to_owned()))
        .map_err(SessionError::Settings)?;
    let event = ThreadEvent::SettingChanged {
        change: undone.clone(),
    };
    match open {
        Some(hub) => hub.record(event),
        None => {
            deps.store().open(thread)?.append(event)?;
            if let Some(notify) = &deps.notify {
                notify(thread);
            }
        }
    }
    Ok(undone)
}

mod choice_slot;
pub use choice_slot::{ChoiceSlot, change_stored_choice};
mod choices;
pub use choices::{main_agent_choices, reasoning_for, with_pickers, worker_choices};

mod delivery;
mod follow;
mod open;
mod prepare;
mod prompt;

mod recovery;
mod review;

mod tools;
use tools::{SettingsAccess, ThreadTools};

struct PendingCard {
    permission: bool,
    question: String,
    sender: Option<oneshot::Sender<String>>,
    plan_revision: Option<u64>,
}

struct Cards {
    record: Recorder,
    pending: Mutex<HashMap<String, PendingCard>>,
    next: AtomicU64,
    approve_plan: std::sync::OnceLock<Arc<dyn Fn(u64) -> bool + Send + Sync>>,
}

/// Where the user's answer on a card went.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answered {
    /// The agent was still waiting and has it.
    Delivered,
    /// Nothing waits for it any more (the question timed out, or the app restarted): the
    /// answer goes to the agent as the user's next message, which is this text.
    AsMessage(String),
}

pub(crate) mod cards;
pub use cards::{CardAnswerer, DISMISSED, dismissed};

/// How a message's turn ended, after any follow-ups the gate asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TurnOutcome {
    pub stop_reason: String,
    /// What the run still lacked when the follow-ups ran out.
    pub missing: Option<String>,
}

mod helpers;
pub use helpers::{ATTENTION, Canceller};
use helpers::{Helpers, Live};

enum FirstPrompt {
    Start,
    Handover { from: String, intro: String },
}

pub struct ThreadSession {
    owner: Option<recovery::Lease>,
    recovery: Option<String>,
    deps: SessionDeps,
    thread: Arc<Mutex<Thread>>,
    hub: RunHub,
    workers: Workers,
    checks: Checks,
    cards: Arc<Cards>,
    provider: ProviderDefinition,
    mode: Option<String>,
    skills: crate::skills::tools::SkillTools,
    cwd: PathBuf,
    mcp_session: McpSession,
    live: Live,
    events: Option<mpsc::UnboundedReceiver<AgentEvent>>,
    helpers: Helpers,
    background: Option<helpers::Background>,
    inbox: Option<delivery::Inbox>,
    receipt: Option<Box<dyn FnOnce() + Send + Sync>>,
    last_turn: Instant,
    stream: stream::Stream,
    tokens: crate::tokens::TokenLedger,
    first_prompt: Option<FirstPrompt>,
    running: Arc<AtomicBool>,
    settings_access: SettingsAccess,
    settings_stamp: u64,
    /// The preferences text the agent last got, so a change goes out once.
    preferences_sent: Option<String>,
    memory_sent: Option<u32>,
    /// What the agent last got about its project, so a change goes out once.
    project_sent: Option<String>,
    choice: ChoiceSlot,
    /// The agent takes image blocks in a prompt (ACP prompt capabilities).
    images: bool,
    model_change: Option<String>,
    /// Spec 73: messages for the running turn; taken out while a prompt runs.
    steering: Option<mpsc::UnboundedReceiver<SteerRequest>>,
    steer_sender: Arc<Mutex<mpsc::UnboundedSender<SteerRequest>>>,
    /// Spec 73: the agent takes messages into a running turn.
    steers: Arc<AtomicBool>,
}

mod steering;
use steering::SteerRequest;
pub use steering::Steerer;

fn lock_words(words: &LiveSlot) -> std::sync::MutexGuard<'_, Option<LiveText>> {
    words
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Spec 69: what a view built from the ledger misses while the turn holds the session.
pub fn live_words(words: &LiveSlot) -> Option<LiveText> {
    lock_words(words).clone()
}

fn lock<T>(thread: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    thread
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

mod blocks;
use blocks::{plain, prompt_blocks, starts_subagent, text_of};

impl ThreadSession {
    /// Starts a thread with the user's first message and runs its first turn.
    pub async fn start(
        deps: SessionDeps,
        provider: &str,
        project: Option<PathBuf>,
        message: &str,
    ) -> Result<(Self, TurnOutcome), SessionError> {
        let choice = ThreadChoice {
            trust: deps.settings.threads.default_trust,
            ..ThreadChoice::default()
        };
        Self::start_with(deps, provider, project, message, choice).await
    }

    /// `start` with the model and trust level the user picked (spec 46, 47).
    pub async fn start_with(
        deps: SessionDeps,
        provider: &str,
        project: Option<PathBuf>,
        message: &str,
        choice: ThreadChoice,
    ) -> Result<(Self, TurnOutcome), SessionError> {
        let mut session = Self::create(deps, provider, project, message, choice)?;
        let outcome = session.send(message).await?;
        Ok((session, outcome))
    }

    pub fn directory(&self) -> &std::path::Path {
        &self.cwd
    }

    pub fn id(&self) -> String {
        lock(&self.thread).meta().id.clone()
    }

    pub fn hub(&self) -> &RunHub {
        &self.hub
    }

    pub async fn drain_checks(&self) {
        self.checks.drain().await;
    }

    pub fn choice_slot(&self) -> &ChoiceSlot {
        &self.choice
    }

    pub fn workers(&self) -> &Workers {
        &self.workers
    }

    /// Answers cards while a turn runs, such as from the UI.
    pub fn card_answerer(&self) -> CardAnswerer {
        CardAnswerer(Arc::clone(&self.cards))
    }

    pub fn agent_running(&self) -> bool {
        self.live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .is_some()
    }

    /// The user's next message in the thread.
    pub async fn send(&mut self, message: &str) -> Result<TurnOutcome, SessionError> {
        self.send_with(message, Vec::new()).await
    }

    /// Spec 68: a message with the files the user attached. Each must be one `media::save` wrote.
    pub async fn send_with(
        &mut self,
        message: &str,
        attachments: Vec<MediaFile>,
    ) -> Result<TurnOutcome, SessionError> {
        self.send_batch(&[message.to_owned()], attachments).await
    }

    pub async fn send_batch(
        &mut self,
        messages: &[String],
        attachments: Vec<MediaFile>,
    ) -> Result<TurnOutcome, SessionError> {
        self.send_input(Some(messages), attachments).await
    }

    /// True while a message's turn runs, readable without the session.
    /// Spec 69: what the main agent is writing now, for a view built while the turn runs.
    pub fn live_slot(&self) -> LiveSlot {
        Arc::clone(&self.stream.words)
    }

    pub fn running_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.running)
    }

    /// Spec 28: stops the agent after `agents.idleStopSeconds` without a turn. `now` is passed
    /// in so the caller's clock decides.
    pub async fn stop_if_idle(&mut self, now: Instant) -> bool {
        let idle = Duration::from_secs(self.deps.settings.agents.idle_stop_seconds);
        let background = self.background.as_ref();
        let last = background.map_or(self.last_turn, |b| b.last_event().max(self.last_turn));
        if self.helpers.active_within(now, idle)
            || background.is_some_and(helpers::Background::working)
            || !self.agent_running()
            || now.saturating_duration_since(last) < idle
        {
            return false;
        }
        self.stop_agent().await;
        true
    }

    async fn stop_agent(&mut self) {
        self.stop_background().await;
        let live = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        if let Some((agent, _)) = live {
            agent.stop().await;
        }
        self.events = None;
    }

    /// Stops the agent and closes the thread's MCP access.
    pub async fn close(mut self) {
        self.stop_agent().await;
        self.deps.mcp.unregister(&self.mcp_session);
    }

    /// Spec 42: `harness.json` in the ended run's evidence folder.
    fn record_run(&self) -> Result<(), SessionError> {
        let state = self.hub.state();
        let Some(run) = state.run else {
            return Ok(());
        };
        let workers = self.workers.all();
        let checks = self.checks.all();
        if workers.is_empty() && checks.is_empty() && state.decisions.is_none() {
            return Ok(());
        }
        let record = RunRecord {
            decisions: state.decisions,
            run: run.clone(),
            main_provider: self.provider.id.clone(),
            workers,
            checks,
        };
        let folder = self.cwd.join(evidence_dir(&self.cwd)).join(&run);
        std::fs::create_dir_all(&folder)?;
        let json = serde_json::to_string_pretty(&record).map_err(std::io::Error::other)?;
        std::fs::write(folder.join("harness.json"), json + "\n")?;
        Ok(())
    }

    fn record(&self, event: ThreadEvent) -> Result<(), SessionError> {
        self.sink().record(event)
    }

    fn mcp_servers(&self) -> Result<Vec<acp::McpServer>, SessionError> {
        let mut servers = vec![self.deps.mcp.acp_server(&self.mcp_session)];
        servers.extend(
            crate::mcp::extra_servers(&self.deps.settings.mcp_servers, McpTarget::Main)
                .map_err(SessionError::Settings)?,
        );
        Ok(servers)
    }
}

#[cfg(test)]
mod handover_tests;
#[cfg(test)]
mod picker_tests;
mod stream;
mod unsaved;
