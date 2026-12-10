//! Commands for the thread view. One thread is open at a time; its turns run in the
//! background and the UI hears `thread-changed` with the thread's id whenever the ledger grows.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use harness_contracts::{
    CapabilityMatrix, MainAgentChoice, MediaFile, ProviderDefinition, ResourceKind, Resources, Settings,
    ThreadChoice, ThreadMeta, ThreadRow, ThreadStatus, ThreadView, Trust,
};
use harness_core::mcp::McpServer;
use harness_core::resources::{self, Target};
use harness_core::run_gate::RunHub;
use harness_core::session::{
    self, Canceller, CardAnswerer, ChoiceSlot, SessionDeps, ThreadSession, main_agent_choices,
};
use harness_core::workers::Workers;
use harness_core::{paths, probe, providers, sidebar};
use tauri::{AppHandle, Emitter, Manager, State};

pub const CHANGED: &str = "thread-changed";
pub const PROBE_PROGRESS: &str = "probe-progress";

/// The open thread's controls that work while its turn holds the session.
struct Controls {
    id: String,
    canceller: Canceller,
    cards: CardAnswerer,
    workers: Workers,
    hub: RunHub,
    running: Arc<AtomicBool>,
    choice: ChoiceSlot,
}

/// A message waiting for the running turn to end, with the files attached to it.
#[derive(Clone)]
struct Queued {
    text: String,
    attachments: Vec<MediaFile>,
}

pub struct Threads {
    /// Shared by every session; the probe in it changes when Lucas runs the probe again.
    deps: Mutex<SessionDeps>,
    probing: AtomicBool,
    session: Arc<tokio::sync::Mutex<Option<ThreadSession>>>,
    controls: Mutex<Option<Controls>>,
    /// Lucas's messages for the open thread sent while its turn runs; they go as one next turn.
    queued: Arc<Mutex<Vec<Queued>>>,
    /// Keeps the last sample, so CPU shares are measured between two of them (spec 56).
    sampler: Mutex<harness_acp::Sampler>,
    /// Sidebar rows by thread, with the ledger size and running flag they were built from. A
    /// ledger only grows, so only threads that changed are read again.
    rows: Mutex<HashMap<String, (u64, bool, ThreadRow)>>,
}

fn read_providers(home: &std::path::Path) -> Result<Vec<ProviderDefinition>, String> {
    let file = home.join("providers.json");
    let overrides = match std::fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str(&text)
            .map_err(|error| format!("{} is not a provider list: {error}", file.display()))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(format!("could not read {}: {error}", file.display())),
    };
    Ok(providers::merge(overrides))
}

fn read_probe() -> Option<CapabilityMatrix> {
    let text = std::fs::read_to_string(paths::latest_probe()?).ok()?;
    serde_json::from_str(&text).ok()
}

impl Threads {
    /// Starts Harness's MCP server and reads what threads need.
    pub async fn start(app: AppHandle, settings: Settings) -> Result<Self, String> {
        let home = paths::harness_home().ok_or("no home folder for Harness")?;
        let mcp = McpServer::start(&settings.mcp)
            .await
            .map_err(|error| format!("could not start the MCP server: {error}"))?;
        let notify: session::Notify = Arc::new(move |id: &str| {
            let _ = app.emit(CHANGED, id.to_owned());
        });
        Ok(Self {
            probing: AtomicBool::new(false),
            deps: Mutex::new(SessionDeps {
                providers: read_providers(&home)?,
                home,
                settings,
                probe: read_probe(),
                mcp: Arc::new(mcp),
                notify: Some(notify),
            }),
            session: Arc::default(),
            controls: Mutex::default(),
            queued: Arc::default(),
            sampler: Mutex::new(harness_acp::Sampler::new()),
            rows: Mutex::default(),
        })
    }

    /// The shared deps with the settings as the file says now, since a thread or Lucas may
    /// have changed them (spec 52). A file that does not load leaves the last good settings.
    pub(crate) fn deps(&self) -> SessionDeps {
        let mut deps = self
            .deps
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Ok(settings) = harness_core::settings::load_from(&deps.home.join("settings.json")) {
            deps.settings = settings;
        }
        deps.clone()
    }

    fn controls(&self) -> std::sync::MutexGuard<'_, Option<Controls>> {
        self.controls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The open thread's id while its turn or one of its workers runs.
    fn running_thread(&self) -> Option<String> {
        let controls = self.controls();
        let controls = controls.as_ref()?;
        let running =
            controls.running.load(Ordering::SeqCst) || !controls.workers.processes().is_empty();
        running.then(|| controls.id.clone())
    }

    fn busy(&self) -> bool {
        self.controls()
            .as_ref()
            .is_some_and(|controls| controls.running.load(Ordering::SeqCst))
    }

    async fn adopt(&self, session: ThreadSession) {
        *self.controls() = Some(Controls {
            id: session.id(),
            canceller: session.canceller(),
            cards: session.card_answerer(),
            workers: session.workers().clone(),
            hub: session.hub().clone(),
            running: session.running_flag(),
            choice: session.choice_slot().clone(),
        });
        self.queue().clear();
        let old = self.session.lock().await.replace(session);
        if let Some(old) = old {
            old.close().await;
        }
    }

    /// Runs a turn in the background; the UI follows it through `thread-changed`.
    fn run_turn(&self, message: String) {
        self.run_turn_with(message, Vec::new());
    }

    fn run_turn_with(&self, message: String, attachments: Vec<MediaFile>) {
        let session = Arc::clone(&self.session);
        let queued = Arc::clone(&self.queued);
        if let Some(controls) = self.controls().as_ref() {
            controls.running.store(true, Ordering::SeqCst);
        }
        tauri::async_runtime::spawn(async move {
            let mut session = session.lock().await;
            let Some(session) = session.as_mut() else {
                return;
            };
            let mut message = message;
            let mut attachments = attachments;
            loop {
                // A failed turn is in the ledger as an error; nothing else to do here.
                let _ = session
                    .send_with(&message, std::mem::take(&mut attachments))
                    .await;
                let waiting: Vec<Queued> = std::mem::take(
                    &mut *queued
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner),
                );
                if waiting.is_empty() {
                    break;
                }
                message = waiting
                    .iter()
                    .map(|queued| queued.text.as_str())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                attachments = waiting
                    .into_iter()
                    .flat_map(|queued| queued.attachments)
                    .collect();
            }
        });
    }

    fn queue(&self) -> std::sync::MutexGuard<'_, Vec<Queued>> {
        self.queued
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Spec 28: stops the open thread's agent once it has been idle long enough.
    pub fn watch_idle(self: &Arc<Self>) {
        let threads = Arc::clone(self);
        let idle = threads.deps().settings.agents.idle_stop_seconds.max(4);
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(idle / 4));
            loop {
                tick.tick().await;
                if let Ok(mut session) = threads.session.try_lock()
                    && let Some(session) = session.as_mut()
                {
                    session.stop_if_idle(Instant::now()).await;
                }
            }
        });
    }
}

type Shared<'a> = State<'a, Arc<Threads>>;

#[tauri::command]
pub fn main_agents(threads: Shared<'_>) -> Vec<MainAgentChoice> {
    let deps = threads.deps();
    session::with_pickers(
        main_agent_choices(deps.probe.as_ref(), &deps.providers),
        &deps.settings.pickers,
    )
}

/// The trust level the new-thread page preselects (setting `threads.defaultTrust`).
#[tauri::command]
pub fn default_trust(threads: Shared<'_>) -> Trust {
    threads.deps().settings.threads.default_trust
}

/// Spec 61: the sidebar's rows, pinned first, then the latest activity first.
#[tauri::command]
pub fn list_threads(threads: Shared<'_>) -> Result<Vec<ThreadRow>, String> {
    let deps = threads.deps();
    let store = deps.store();
    let fold_before = sidebar::fold_before(
        std::time::SystemTime::now(),
        deps.settings.threads.fold_done_after_hours,
    );
    let running = threads.running_thread();
    let metas = store.list().map_err(|error| error.to_string())?;
    let mut cache = threads
        .rows
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut rows = Vec::with_capacity(metas.len());
    for meta in metas {
        let is_running = running.as_deref() == Some(meta.id.as_str());
        let length = store.ledger_len(&meta.id).unwrap_or(0);
        let row = match cache.get(&meta.id) {
            Some((cached_length, cached_running, row))
                if *cached_length == length && *cached_running == is_running =>
            {
                ThreadRow {
                    older: row.status == ThreadStatus::Done
                        && row.last_activity.as_str() < fold_before.as_str(),
                    meta,
                    ..row.clone()
                }
            }
            _ => {
                let entries = store.entries(&meta.id).unwrap_or_default();
                let row = sidebar::row(meta, &entries, is_running, &fold_before);
                cache.insert(row.meta.id.clone(), (length, is_running, row.clone()));
                row
            }
        };
        rows.push(row);
    }
    Ok(sidebar::sorted(rows))
}

fn change_meta(
    threads: &Threads,
    id: &str,
    change: impl FnOnce(&mut ThreadMeta),
) -> Result<(), String> {
    let deps = threads.deps();
    deps.store()
        .update_meta(id, change)
        .map_err(|error| error.to_string())?;
    if let Some(notify) = &deps.notify {
        notify(id);
    }
    Ok(())
}

/// Spec 61: a new title from the sidebar.
#[tauri::command]
pub fn rename_thread(threads: Shared<'_>, id: String, title: String) -> Result<(), String> {
    let title = title.trim().to_owned();
    if title.is_empty() {
        return Err("a thread needs a title".into());
    }
    change_meta(&threads, &id, |meta| meta.title = title)
}

#[tauri::command]
pub fn pin_thread(threads: Shared<'_>, id: String, pinned: bool) -> Result<(), String> {
    change_meta(&threads, &id, |meta| meta.pinned = pinned)
}

/// Spec 61: takes a thread out of the sidebar. A running thread is stopped first.
#[tauri::command]
pub fn archive_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    if threads.running_thread().as_deref() == Some(id.as_str()) {
        return Err("stop the thread before you archive it".into());
    }
    change_meta(&threads, &id, |meta| meta.archived = true)
}

/// Spec 61: Stop from the sidebar: the turn, every worker and the agent's process.
#[tauri::command]
pub async fn stop_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    let (canceller, workers) = match threads.controls().as_ref() {
        Some(controls) if controls.id == id => {
            (controls.canceller.clone(), controls.workers.clone())
        }
        _ => return Ok(()),
    };
    for (worker, ..) in workers.processes() {
        let _ = workers.stop(&worker);
    }
    canceller.stop_process().await;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

/// Spec 61: opens the thread's project folder in the system's file manager.
#[tauri::command]
pub fn open_thread_folder(threads: Shared<'_>, id: String) -> Result<(), String> {
    let meta = threads
        .deps()
        .store()
        .meta(&id)
        .map_err(|error| error.to_string())?;
    let folder = meta.project.ok_or("this thread has no project folder")?;
    crate::open_folder(std::path::Path::new(&folder))
}

/// A rename from the sidebar reaches the open session's view without reopening it.
fn with_current_title(threads: &Threads, mut view: ThreadView) -> ThreadView {
    let current = threads.deps().store().meta(&view.meta.id).ok();
    if let Some(current) = current {
        view.meta.title = current.title;
        view.meta.pinned = current.pinned;
        view.meta.archived = current.archived;
    }
    view
}

#[tauri::command]
pub async fn thread_view(
    threads: Shared<'_>,
    allowed: State<'_, crate::media::Allowed>,
    id: String,
) -> Result<ThreadView, String> {
    let view = open_view(&threads, id)
        .await
        .map(|view| with_current_title(&threads, view))?;
    // Spec 68: the app serves exactly the files the view names.
    allowed.allow_view(&view);
    Ok(view)
}

async fn open_view(threads: &Threads, id: String) -> Result<ThreadView, String> {
    let open = threads
        .controls()
        .as_ref()
        .map(|controls| controls.id.clone());
    if open.as_deref() == Some(id.as_str()) {
        let running = threads.busy();
        let queued: Vec<String> = threads
            .queue()
            .iter()
            .map(|queued| queued.text.clone())
            .collect();
        // While a turn holds the session, the saved state is what the last turn left.
        if let Ok(session) = threads.session.try_lock()
            && let Some(session) = session.as_ref()
        {
            return session
                .view()
                .map(|mut view| {
                    view.queued = queued;
                    view
                })
                .map_err(|error| error.to_string());
        }
        let mut view =
            session::stored_view(&threads.deps(), &id).map_err(|error| error.to_string())?;
        view.turn_running = running;
        view.queued = queued;
        let waiting = threads
            .controls()
            .as_ref()
            .and_then(|controls| controls.choice.peek());
        if let Some(choice) = waiting {
            view.meta.model = choice.model;
            view.meta.thought_level = choice.thought_level;
            view.meta.trust = choice.trust;
        }
        return Ok(view);
    }
    session::stored_view(&threads.deps(), &id).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn start_thread(
    threads: Shared<'_>,
    provider: String,
    project: Option<String>,
    message: String,
    choice: ThreadChoice,
) -> Result<String, String> {
    if threads.busy() {
        return Err("a turn is still running; stop it or wait".into());
    }
    let project = project
        .filter(|path| !path.trim().is_empty())
        .map(PathBuf::from);
    if let Some(project) = &project
        && !project.is_dir()
    {
        return Err(format!("{} is not a folder", project.display()));
    }
    let session = ThreadSession::create(threads.deps(), &provider, project, &message, choice)
        .map_err(|error| error.to_string())?;
    let id = session.id();
    threads.adopt(session).await;
    threads.run_turn(message);
    Ok(id)
}

#[tauri::command]
pub async fn send_message(
    threads: Shared<'_>,
    id: String,
    message: String,
    attachments: Option<Vec<MediaFile>>,
) -> Result<(), String> {
    let attachments = attachments.unwrap_or_default();
    let open_id = threads
        .controls()
        .as_ref()
        .map(|controls| controls.id.clone());
    if threads.busy() {
        if open_id.as_deref() != Some(id.as_str()) {
            return Err("another thread's turn is still running; stop it or wait".into());
        }
        // Lucas writes while the agent works: the message waits and goes as the next turn.
        threads.queue().push(Queued {
            text: message,
            attachments,
        });
        if let Some(notify) = &threads.deps().notify {
            notify(&id);
        }
        return Ok(());
    }
    let open = threads
        .controls()
        .as_ref()
        .map(|controls| controls.id.clone());
    if open.as_deref() != Some(id.as_str()) {
        let session =
            ThreadSession::open(threads.deps(), &id).map_err(|error| error.to_string())?;
        threads.adopt(session).await;
    }
    threads.run_turn_with(message, attachments);
    Ok(())
}

/// Spec 58: a model, thought level or trust level picked in the thread. It holds from the
/// next turn; a turn that is running keeps what it started with.
#[tauri::command]
pub async fn change_choice(
    threads: Shared<'_>,
    id: String,
    choice: ThreadChoice,
) -> Result<(), String> {
    let slot = threads
        .controls()
        .as_ref()
        .filter(|controls| controls.id == id)
        .map(|controls| controls.choice.clone());
    let Some(slot) = slot else {
        return session::change_stored_choice(&threads.deps(), &id, choice)
            .map_err(|error| error.to_string());
    };
    slot.set(choice);
    // When no turn holds the session, the choice is saved now; otherwise the next turn takes it.
    if let Ok(mut session) = threads.session.try_lock()
        && let Some(session) = session.as_mut()
    {
        session
            .apply_choice()
            .await
            .map_err(|error| error.to_string())?;
    }
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

#[tauri::command]
pub fn stop_turn(threads: Shared<'_>) {
    if let Some(controls) = threads.controls().as_ref() {
        controls.canceller.cancel();
    }
}

/// Stops one worker of the open thread; its row then reads stopped.
#[tauri::command]
pub fn stop_worker(threads: Shared<'_>, id: String, worker: String) -> Result<(), String> {
    match threads.controls().as_ref() {
        Some(controls) if controls.id == id => controls.workers.stop(&worker),
        _ => Err("the thread is not open, so it has no running workers".into()),
    }
}

/// Spec 56: one sample of Harness and the open thread's agent processes.
#[tauri::command]
pub fn resources(threads: Shared<'_>) -> Resources {
    let deps = threads.deps();
    let mut targets = vec![Target::harness()];
    if let Some(controls) = threads.controls().as_ref() {
        let title = deps
            .store()
            .list()
            .ok()
            .and_then(|list| list.into_iter().find(|meta| meta.id == controls.id))
            .map(|meta| meta.title);
        if let Some((provider, pid)) = controls.canceller.process() {
            targets.push(Target {
                kind: ResourceKind::MainAgent,
                pid,
                provider: Some(provider),
                thread: Some(controls.id.clone()),
                thread_title: title.clone(),
                worker: None,
                role: None,
            });
        }
        for (worker, role, provider, pid) in controls.workers.processes() {
            targets.push(Target {
                kind: ResourceKind::Worker,
                pid,
                provider: Some(provider),
                thread: Some(controls.id.clone()),
                thread_title: title.clone(),
                worker: Some(worker),
                role: Some(role),
            });
        }
    }
    let mut sampler = threads
        .sampler
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    resources::sample(
        &mut sampler,
        targets,
        deps.settings.resources.sample_seconds,
    )
}

/// Spec 57: stops a main agent's or a worker's process from the resources page.
#[tauri::command]
pub async fn stop_process(
    threads: Shared<'_>,
    thread: String,
    worker: Option<String>,
) -> Result<(), String> {
    let (canceller, workers) = match threads.controls().as_ref() {
        Some(controls) if controls.id == thread => {
            (controls.canceller.clone(), controls.workers.clone())
        }
        _ => return Err("that thread is not open, so its agents are not running".into()),
    };
    match worker {
        Some(worker) => workers.stop(&worker),
        None => {
            canceller.stop_process().await;
            Ok(())
        }
    }
}

/// Spec 51: Lucas's Undo on a settings line in a thread.
#[tauri::command]
pub fn undo_setting(threads: Shared<'_>, id: String, change: u64) -> Result<(), String> {
    let hub = threads
        .controls()
        .as_ref()
        .filter(|controls| controls.id == id)
        .map(|controls| controls.hub.clone());
    session::undo_setting(&threads.deps(), &id, change, hub.as_ref())
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn answer_card(
    threads: Shared<'_>,
    id: String,
    card: String,
    answer: String,
) -> Result<(), String> {
    let open = threads
        .controls()
        .as_ref()
        .filter(|controls| controls.id == id)
        .map(|controls| controls.cards.clone());
    let answered = match open {
        Some(cards) => cards.answer(&card, &answer),
        None => {
            // The thread is not running: record the answer and send it as a message.
            let session =
                ThreadSession::open(threads.deps(), &id).map_err(|error| error.to_string())?;
            threads.adopt(session).await;
            let cards = threads
                .controls()
                .as_ref()
                .map(|controls| controls.cards.clone())
                .ok_or("the thread did not open")?;
            cards.answer(&card, &answer)
        }
    };
    if let session::Answered::AsMessage(message) = answered {
        if threads.busy() {
            threads.queue().push(Queued {
                text: message,
                attachments: Vec::new(),
            });
        } else {
            threads.run_turn(message);
        }
    }
    Ok(())
}

/// Probes every provider again, or only `provider` (spec 65), and keeps the result for the main
/// agent picker. Each line of progress reaches the UI as `probe-progress`.
#[tauri::command]
pub async fn run_probe(
    app: AppHandle,
    threads: Shared<'_>,
    provider: Option<String>,
) -> Result<CapabilityMatrix, String> {
    if threads.probing.swap(true, Ordering::SeqCst) {
        return Err("a probe is already running".into());
    }
    let deps = threads.deps();
    let log = move |line: &str| {
        let _ = app.emit(PROBE_PROGRESS, line.to_owned());
    };
    let capability = match provider {
        None => probe::probe_all(&deps.providers, &deps.settings.probe, &deps.mcp, &log).await,
        Some(id) => match deps.providers.iter().find(|definition| definition.id == id) {
            Some(definition) => {
                let report =
                    probe::probe_provider(definition, &deps.settings.probe, &deps.mcp, &log).await;
                probe::with_report(deps.probe.clone(), report, &deps.providers)
            }
            None => {
                threads.probing.store(false, Ordering::SeqCst);
                return Err(format!("Harness knows no provider named {id}"));
            }
        },
    };
    threads.probing.store(false, Ordering::SeqCst);
    probe::save_latest(&capability)?;
    threads
        .deps
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .probe = Some(capability.clone());
    Ok(capability)
}

/// Starts the thread service; the app runs without threads if it cannot.
pub fn install(app: &tauri::App, settings: Settings) {
    let handle = app.handle().clone();
    match tauri::async_runtime::block_on(Threads::start(handle, settings)) {
        Ok(threads) => {
            let threads = Arc::new(threads);
            threads.watch_idle();
            app.manage(threads);
        }
        Err(error) => eprintln!("threads are unavailable: {error}"),
    }
}
