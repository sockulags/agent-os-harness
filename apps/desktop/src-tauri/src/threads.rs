//! Each open thread owns its agent session. Commands and events address it by id.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use harness_contracts::{
    CapabilityMatrix, FollowUp, ListVersion, LiveText, MainAgentChoice, MediaFile,
    ProviderDefinition, ResourceKind, Resources, Settings, ThreadChoice, ThreadList, ThreadLive,
    ThreadMeta, ThreadRow, ThreadStatus, ThreadView, Trust,
};
use harness_contracts::{ProviderReport, ProviderVersion, VersionAction};
use harness_core::mcp::McpServer;
use harness_core::resources::{self, Target};
use harness_core::run_gate::RunHub;
use harness_core::session::{
    self, Canceller, CardAnswerer, ChoiceSlot, SessionDeps, Steerer, ThreadSession,
    main_agent_choices,
};
use harness_core::versions::Versions;
use harness_core::workers::Workers;
use harness_core::{paths, probe, providers, sidebar, worktree::thread_origin};
use tauri::{AppHandle, Emitter, Manager, State};

pub const CHANGED: &str = "thread-changed";
/// Spec 69: carries a `ThreadLive`, the words a turn is writing, between two `thread-changed`.
pub const LIVE: &str = "thread-live";
/// Spec 70: carries a thread id the window should open, from a click on a notification.
pub const OPEN: &str = "open-thread";
pub const PROBE_PROGRESS: &str = "probe-progress";

/// Controls remain available while a turn holds its own session lock.
struct Controls {
    session: tokio::sync::Mutex<Option<ThreadSession>>,
    directory: PathBuf,
    inbox: Arc<Queues>,
    pause: Box<dyn Fn() -> Result<(), session::SessionError> + Send + Sync>,
    scheduled: AtomicBool,
    stopped: AtomicBool,
    /// A project's chat. It leads threads, so it takes none of their slots.
    chat: bool,
    id: String,
    canceller: Canceller,
    cards: CardAnswerer,
    workers: Workers,
    hub: RunHub,
    running: Arc<AtomicBool>,
    choice: ChoiceSlot,
    /// Spec 69: the words the running turn is writing.
    words: session::LiveSlot,
    /// Spec 73: puts the user's messages into the running turn.
    steerer: Steerer,
}

pub(crate) mod inbox;
use harness_contracts::WaitingMessage as Queued;
use inbox::Queues;

mod choices;
mod deferred;

#[derive(Clone, Copy, PartialEq, Eq)]
struct RowKey {
    ledger: harness_core::ledger::LedgerMark,
    running: bool,
    plan_revision: u64,
    idle: Option<ThreadStatus>,
    done_through: Option<u64>,
}

pub struct Threads {
    deps: Mutex<SessionDeps>,
    settings_reader: Mutex<harness_core::settings::SettingsReader>,
    probing: tokio::sync::Mutex<()>,
    catalog: Mutex<ProviderCatalog>,
    sessions: Mutex<HashMap<String, Arc<Controls>>>,
    admission: tokio::sync::Mutex<()>,
    preparing: Mutex<Vec<Arc<Option<PathBuf>>>>,
    draft_checkout: Mutex<start::DraftCheckout>,
    /// A paused thread keeps its own messages when another thread is opened.
    queued: Arc<Queues>,
    deferred: deferred::Deferred,
    /// Keeps the last sample, so CPU shares are measured between two of them (spec 56).
    sampler: Mutex<harness_acp::Sampler>,
    history: Mutex<harness_core::history::HistoryCache>,
    rows: Mutex<rows::Rows>,
    saved_rows: rows::saved::SavedRows,
    /// Spec 69: each thread's status and open questions, so a notification marks a change.
    notices: Mutex<HashMap<String, notices::Seen>>,
    /// Lines already read for notifications, so each event reads only the new ones.
    followed: Mutex<harness_core::ledger::Followed>,
}

impl Threads {
    fn new(deps: SessionDeps, targets: Vec<ProviderDefinition>, versions: Versions) -> Self {
        Self {
            probing: tokio::sync::Mutex::new(()),
            catalog: Mutex::new(ProviderCatalog { targets, versions }),
            queued: Arc::new(Queues::new(&deps.home)),
            deferred: Default::default(),
            saved_rows: rows::saved::SavedRows::new(&deps.home),
            deps: Mutex::new(deps),
            settings_reader: Mutex::default(),
            sessions: Mutex::default(),
            admission: Default::default(),
            preparing: Mutex::default(),
            draft_checkout: Mutex::default(),
            sampler: Mutex::new(harness_acp::Sampler::new()),
            history: Mutex::default(),
            rows: Mutex::default(),
            notices: Mutex::default(),
            followed: Mutex::default(),
        }
    }

    pub(crate) fn project_workers(&self, id: &str) -> Option<Workers> {
        self.controls(id).map(|c| c.workers.clone())
    }

    fn sessions(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Controls>>> {
        self.sessions
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn controls(&self, id: &str) -> Option<Arc<Controls>> {
        self.sessions().get(id).cloned()
    }

    fn all(&self) -> Vec<Arc<Controls>> {
        self.sessions().values().cloned().collect()
    }

    fn check_session_change(&self, id: &str) -> Result<(), String> {
        if self.running(id) {
            return Err("Wait for this thread and its workers to finish.".into());
        }
        Ok(())
    }

    fn running(&self, id: &str) -> bool {
        self.controls(id).is_some_and(|c| c.active())
    }

    async fn adopt(&self, session: ThreadSession) -> Arc<Controls> {
        let controls = Arc::new(Controls {
            directory: session.directory().to_owned(),
            inbox: Arc::clone(&self.queued),
            pause: Box::new(session.pause_handle()),
            scheduled: AtomicBool::new(false),
            stopped: AtomicBool::new(false),
            chat: self.is_chat(&session.id()),
            id: session.id(),
            canceller: session.canceller(),
            cards: session.card_answerer(),
            workers: session.workers().clone(),
            hub: session.hub().clone(),
            running: session.running_flag(),
            choice: session.choice_slot().clone(),
            words: session.live_slot(),
            steerer: session.steerer(),
            session: tokio::sync::Mutex::new(Some(session)),
        });
        let old = {
            // A background probe may finish between opening the session and adopting it.
            let deps = self
                .deps
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            controls.workers.refresh_providers(&deps);
            self.sessions()
                .insert(controls.id.clone(), controls.clone())
        };
        if let Some(old) = old
            && let Some(previous) = old.session.lock().await.take()
        {
            previous.close().await;
        }
        controls
    }
}

pub(crate) type Shared<'a> = State<'a, Arc<Threads>>;

/// Spec 61: the sidebar's rows, pinned first, then the latest activity first. `changed` names the
/// threads to read again. A page that sends the version it holds gets only what differs from it.
#[tauri::command]
pub async fn list_threads(
    threads: Shared<'_>,
    changed: Option<Vec<String>>,
    base: Option<ListVersion>,
) -> Result<ThreadList, String> {
    let threads = Arc::clone(threads.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let rows = rows::listed(&threads, &changed.unwrap_or_default(), base.as_ref());
        rows::saved::save_if_due(&threads);
        rows
    })
    .await
    .map_err(|error| error.to_string())?
}

pub(crate) mod rows;
#[cfg(test)]
use rows::thread_rows;

mod lifecycle;
pub(crate) use lifecycle::*;

mod admission;
pub(crate) mod catalog;
pub use catalog::*;
pub(crate) mod pausing;

/// Spec 61: opens the thread's project folder in the system's file manager.
#[tauri::command(async)]
pub fn open_thread_folder(threads: Shared<'_>, id: String) -> Result<(), String> {
    let meta = threads
        .deps()
        .store()
        .meta(&id)
        .map_err(|error| error.to_string())?;
    let folder = meta.project.ok_or("this thread has no folder")?;
    crate::open_folder(std::path::Path::new(&folder))
}

mod review;
pub use review::*;

mod files;
pub use files::*;
mod history;
pub use history::*;

mod view;
use view::{read_view, with_current_title};

mod start;
pub use start::*;

pub use choices::*;

mod steering;
pub use steering::*;

mod workers;
pub use workers::*;

mod handover;
pub use handover::*;

mod processes;
mod projects;
pub use processes::*;

mod cards;
pub use cards::*;

/// Spec 51: the user's Undo on a settings line in a thread.
#[tauri::command(async)]
pub fn undo_setting(threads: Shared<'_>, id: String, change: u64) -> Result<(), String> {
    let hub = threads.controls(&id).map(|controls| controls.hub.clone());
    session::undo_setting(&threads.deps(), &id, change, hub.as_ref())
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub(crate) mod notices;
#[cfg(test)]
use notices::Notice;
use notices::{notice, stalled_notice};

mod install;
mod service;
#[cfg(any(windows, test))]
mod toast;
mod turns;
mod watching;
pub use install::install;

#[cfg(test)]
mod queue_tests;
