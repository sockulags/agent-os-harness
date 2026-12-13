//! Each open thread owns its agent session. Commands and events address it by id.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use harness_contracts::{
    CapabilityMatrix, FollowUp, LiveText, MainAgentChoice, MediaFile, ProviderDefinition,
    ResourceKind, Resources, Settings, ThreadChoice, ThreadLive, ThreadMeta, ThreadRow,
    ThreadStatus, ThreadView, Trust,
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
use harness_core::{paths, probe, providers, sidebar};
use tauri::{AppHandle, Emitter, Manager, State};

pub const CHANGED: &str = "thread-changed";
/// Spec 69: carries a `ThreadLive`, the words a turn is writing, between two `thread-changed`.
pub const LIVE: &str = "thread-live";
/// Spec 70: carries a thread id the window should open, from a click on a notification.
pub const OPEN: &str = "open-thread";
pub const PROBE_PROGRESS: &str = "probe-progress";

/// Controls remain available while a turn holds its own session lock.
struct Controls {
    work_queue: Arc<harness_core::queue::Queue>,
    session: tokio::sync::Mutex<Option<ThreadSession>>,
    directory: PathBuf,
    scheduled: AtomicBool,
    stopped: AtomicBool,
    id: String,
    canceller: Canceller,
    cards: CardAnswerer,
    workers: Workers,
    hub: RunHub,
    running: Arc<AtomicBool>,
    choice: ChoiceSlot,
    /// Spec 69: the words the running turn is writing.
    words: session::LiveSlot,
    /// Spec 73: puts Lucas's messages into the running turn.
    steerer: Steerer,
}

/// A message waiting for the running turn to end, with the files attached to it.
#[derive(Clone)]
struct Queued {
    text: String,
    attachments: Vec<MediaFile>,
}

#[derive(Default)]
struct Queues(Mutex<HashMap<String, Vec<Queued>>>);

impl Queues {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Vec<Queued>>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn push(&self, id: &str, message: Queued) {
        self.lock().entry(id.to_owned()).or_default().push(message);
    }

    fn take(&self, id: &str) -> Vec<Queued> {
        self.lock().remove(id).unwrap_or_default()
    }

    fn texts(&self, id: &str) -> Vec<String> {
        self.lock()
            .get(id)
            .into_iter()
            .flatten()
            .map(|message| message.text.clone())
            .collect()
    }

    fn resume(&self, id: &str, guidance: &str) -> Queued {
        let mut text = "Resume after my pause. Re-read the current files and diff, preserve my edits, and check worker status. Reconcile the plan with all the following messages before continuing. Repeat checks affected by changes since the pause.".to_owned();
        let mut attachments = Vec::new();
        for message in self.take(id) {
            text.push_str("\n\n");
            text.push_str(&message.text);
            attachments.extend(message.attachments);
        }
        if !guidance.trim().is_empty() {
            text.push_str("\n\n");
            text.push_str(guidance.trim());
        }
        Queued { text, attachments }
    }
}

impl Controls {
    fn busy(&self) -> bool {
        self.scheduled.load(Ordering::SeqCst)
    }

    fn active(&self) -> bool {
        self.busy()
            || self.work_queue.active()
            || self
                .workers
                .all()
                .iter()
                .any(|worker| !worker.state.finished())
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct RowKey {
    length: u64,
    running: bool,
    plan_revision: u64,
}

#[derive(Clone)]
struct ProviderCatalog {
    targets: Vec<ProviderDefinition>,
    versions: Versions,
}

impl ProviderCatalog {
    fn change_version(
        &mut self,
        home: &std::path::Path,
        provider: Option<&str>,
        action: VersionAction,
        publish: impl FnOnce(&Self) -> Result<(), String>,
    ) -> Result<(), String> {
        let def = self
            .targets
            .iter()
            .find(|def| Some(def.id.as_str()) == provider)
            .ok_or("Select one provider")?;
        let changed = self.versions.revalidate(home, std::slice::from_ref(def));
        let result = self.versions.change(def, action);
        if changed || result.is_ok() {
            publish(self)?;
        }
        result
    }

    async fn run_checks<F: Future<Output = ProviderReport>>(
        &mut self,
        home: &std::path::Path,
        provider: Option<&str>,
        action: Option<VersionAction>,
        mut probe: impl FnMut(ProviderDefinition) -> F,
        mut publish: impl FnMut(&Self) -> Result<(), String>,
    ) -> Result<(), String> {
        if action == Some(VersionAction::Sync) {
            self.reload(home, provider)?;
            publish(self)?;
        }
        let selected = match provider {
            Some(id) => std::slice::from_ref(
                self.targets
                    .iter()
                    .find(|def| def.id == id)
                    .ok_or("Unknown provider")?,
            ),
            None => self.targets.as_slice(),
        };
        for def in selected {
            // An adapter can change while Harness is open or another provider is checked.
            let changed = self.versions.revalidate(home, std::slice::from_ref(def));
            let targets = match action {
                Some(action) => self.versions.check_targets(def, action),
                None => vec![self.versions.active_launch(def)],
            };
            if changed && targets.is_empty() {
                publish(self)?;
            }
            for checked in targets {
                let launch =
                    harness_core::adapters::resolve(home, std::slice::from_ref(&checked)).remove(0);
                let report = probe(launch.clone()).await;
                let passed =
                    self.versions
                        .record(&checked, &launch, report, &harness_core::matrix::today());
                publish(self)?;
                if !passed && action != Some(VersionAction::Sync) {
                    break;
                }
            }
        }
        Ok(())
    }

    fn reload(&mut self, home: &std::path::Path, provider: Option<&str>) -> Result<(), String> {
        let fresh = read_providers(home)?;
        if let Some(id) = provider {
            let target = self
                .targets
                .iter_mut()
                .find(|def| def.id == id)
                .ok_or("Unknown provider")?;
            *target = fresh
                .into_iter()
                .find(|def| def.id == id)
                .ok_or("Provider removed. Sync all to refresh the list.")?;
            self.versions.revalidate(home, std::slice::from_ref(target));
        } else {
            self.targets = fresh;
            self.versions.revalidate(home, &self.targets);
        }
        Ok(())
    }
}

pub struct Threads {
    deps: Mutex<SessionDeps>,
    probing: tokio::sync::Mutex<()>,
    catalog: Mutex<ProviderCatalog>,
    sessions: Mutex<HashMap<String, Arc<Controls>>>,
    admission: tokio::sync::Mutex<()>,
    /// A paused thread keeps its own messages when another thread is opened.
    queued: Arc<Queues>,
    /// Keeps the last sample, so CPU shares are measured between two of them (spec 56).
    sampler: Mutex<harness_acp::Sampler>,
    rows: Mutex<HashMap<String, (RowKey, ThreadRow)>>,
    /// Spec 69: each thread's status as last seen, so a notification marks a change.
    notices: Mutex<HashMap<String, ThreadStatus>>,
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
    crate::read_matrix(&paths::latest_probe()?).ok().flatten()
}

impl Threads {
    /// Starts Harness's MCP server and reads what threads need.
    pub async fn start(app: AppHandle, settings: Settings) -> Result<Arc<Self>, String> {
        let home = paths::harness_home().ok_or("no home folder for Harness")?;
        let mcp = McpServer::start(&settings.mcp)
            .await
            .map_err(|error| format!("could not start the MCP server: {error}"))?;
        let install_app = app.clone();
        let live_app = app.clone();
        let notify: session::Notify = Arc::new(move |id: &str| {
            let _ = app.emit(CHANGED, id.to_owned());
            notice(&app, id);
        });
        let live: session::LiveNotify = Arc::new(move |id: &str, words: &LiveText| {
            let _ = live_app.emit(
                LIVE,
                ThreadLive {
                    id: id.to_owned(),
                    live: words.clone(),
                },
            );
        });
        let targets = read_providers(&home)?;
        let versions = Versions::load(&home, &targets, read_probe())?;
        let (providers, probe) = versions.snapshot(&targets);
        // Spec 72: npm adapters are installed once, in the background; until then npx runs them.
        let install_home = home.clone();
        let install_providers = versions.installation_targets(&targets);
        let threads = Arc::new(Self::new(
            SessionDeps {
                providers,
                home,
                settings,
                probe,
                mcp: Arc::new(mcp),
                notify: Some(notify),
                live: Some(live),
            },
            targets,
            versions,
        ));
        let service = threads.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let installed = |id| {
                let service = service.clone();
                let app = install_app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = service
                        .update_versions(&app, Some(id), Some(VersionAction::Background))
                        .await
                    {
                        eprintln!("Could not check the installed adapter: {error}");
                    }
                });
            };
            for problem in harness_core::adapters::install_missing(
                &install_home,
                &install_providers,
                harness_core::adapters::install,
                installed,
            ) {
                eprintln!("{problem}");
            }
        });
        Ok(threads)
    }

    fn new(deps: SessionDeps, targets: Vec<ProviderDefinition>, versions: Versions) -> Self {
        Self {
            probing: tokio::sync::Mutex::new(()),
            catalog: Mutex::new(ProviderCatalog { targets, versions }),
            deps: Mutex::new(deps),
            sessions: Mutex::default(),
            admission: Default::default(),
            queued: Arc::default(),
            sampler: Mutex::new(harness_acp::Sampler::new()),
            rows: Mutex::default(),
            notices: Mutex::default(),
        }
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
        if let Some(controls) = self.controls(id) {
            controls.work_queue.check_session_change()?;
            if controls.active() {
                return Err("Wait for this thread and its workers to finish.".into());
            }
        }
        Ok(())
    }

    fn sidebar_revision(
        &self,
        store: &harness_core::ledger::ThreadStore,
        id: &str,
    ) -> Result<u64, String> {
        if let Some(controls) = self.controls(id) {
            return Ok(controls.hub.plan_revision());
        }
        store
            .run_state(id)
            .map(|state| state.map_or(0, |run| run.plan_revision))
            .map_err(|error| error.to_string())
    }

    fn running(&self, id: &str) -> bool {
        self.controls(id).is_some_and(|c| c.active())
    }

    // Admission is serialized only until the turn is scheduled. A follow-up in
    // an occupied slot needs neither another slot nor a new working directory.
    fn admit(&self, id: Option<&str>, project: Option<PathBuf>) -> Result<Option<PathBuf>, String> {
        let deps = self.deps();
        let active = self
            .all()
            .into_iter()
            .filter(|c| c.active())
            .collect::<Vec<_>>();
        if active.iter().any(|c| Some(c.id.as_str()) == id) {
            return Ok(project);
        }
        let limit = deps.settings.threads.max_parallel.max(1);
        if active.len() >= limit as usize {
            return Err(format!(
                "All {limit} thread slots are busy. Wait for one to finish or increase threads.maxParallel."
            ));
        }
        let Some(project) = project else {
            return Ok(None);
        };
        let mut directories = active
            .iter()
            .map(|c| c.directory.clone())
            .collect::<Vec<_>>();
        // A thread waiting for Lucas, or paused while he edits, still owns its checkout,
        // so a new thread gets its own copy. Reopening keeps the earlier rule, because two
        // older threads may already share one folder.
        if id.is_none() {
            directories.extend(self.held_directories()?);
        }
        let occupied = directories.iter().map(PathBuf::as_path).collect::<Vec<_>>();
        harness_core::worktree::thread_directory(&project, &occupied, &deps.home, id.is_none())
            .map(Some)
    }

    fn held_directories(&self) -> Result<Vec<PathBuf>, String> {
        let store = self.deps().store();
        Ok(thread_rows(self)?
            .into_iter()
            .filter(|row| !row.meta.archived)
            .filter(|row| {
                row.status != ThreadStatus::Done
                    || store
                        .run_state(&row.meta.id)
                        .ok()
                        .flatten()
                        .is_some_and(|run| run.user_paused == Some(true))
            })
            .filter_map(|row| row.meta.project.map(PathBuf::from))
            .filter(|path| path.is_dir())
            .collect())
    }

    async fn adopt(&self, session: ThreadSession) -> Arc<Controls> {
        let controls = Arc::new(Controls {
            work_queue: session.hub().work_queue(),
            directory: session.directory().to_owned(),
            scheduled: AtomicBool::new(false),
            stopped: AtomicBool::new(false),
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
        let old = self
            .sessions()
            .insert(controls.id.clone(), controls.clone());
        if let Some(old) = old
            && let Some(previous) = old.session.lock().await.take()
        {
            previous.close().await;
        }
        controls
    }

    fn run_turn_with(&self, controls: Arc<Controls>, message: String, attachments: Vec<MediaFile>) {
        self.schedule(
            controls,
            Some(Queued {
                text: message,
                attachments,
            }),
        );
    }

    fn schedule(&self, controls: Arc<Controls>, mut input: Option<Queued>) {
        controls.stopped.store(false, Ordering::SeqCst);
        controls.scheduled.store(true, Ordering::SeqCst);
        controls.running.store(input.is_some(), Ordering::SeqCst);
        let queued = Arc::clone(&self.queued);
        let notify = self.deps().notify;
        tauri::async_runtime::spawn(async move {
            let mut guard = controls.session.lock().await;
            let Some(session) = guard.as_mut() else {
                return;
            };
            loop {
                let follow = match input.take() {
                    Some(next) => session
                        .send_with(&next.text, next.attachments)
                        .await
                        .is_ok_and(|outcome| {
                            outcome.stop_reason == "end_turn" && outcome.missing.is_some()
                        }),
                    None => true,
                };
                if follow {
                    session.follow_reviews(&controls.stopped).await;
                }
                // Decide whether to release the slot under the same lock as enqueue.
                let waiting = {
                    let mut queues = queued.lock();
                    let waiting = if session.hub().on_hold() {
                        Vec::new()
                    } else {
                        queues.remove(&controls.id).unwrap_or_default()
                    };
                    if waiting.is_empty() {
                        controls.scheduled.store(false, Ordering::SeqCst);
                        break;
                    }
                    waiting
                };
                let text = waiting
                    .iter()
                    .map(|queued| queued.text.as_str())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                let attachments = waiting
                    .into_iter()
                    .flat_map(|queued| queued.attachments)
                    .collect();
                input = Some(Queued { text, attachments });
            }
            drop(guard);
            if let Some(notify) = notify {
                notify(&controls.id);
            }
        });
    }

    fn send_waiting(&self, controls: Arc<Controls>) {
        let id = &controls.id;
        if controls.busy() || controls.hub.on_hold() {
            return;
        }
        let waiting = self.queued.take(id);
        if waiting.is_empty() {
            return;
        }
        let message = waiting
            .iter()
            .map(|queued| queued.text.as_str())
            .collect::<Vec<_>>()
            .join("\n\n");
        let attachments = waiting
            .into_iter()
            .flat_map(|queued| queued.attachments)
            .collect();
        self.run_turn_with(controls, message, attachments);
    }

    /// Alert once per stall. A timeout never answers a question.
    pub fn watch_clock(self: &Arc<Self>, app: AppHandle) {
        let threads = Arc::clone(self);
        let minutes = threads.deps().settings.threads.stall_minutes;
        if minutes == 0 {
            return;
        }
        let every = Duration::from_secs(minutes.saturating_mul(10));
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(every);
            let mut seen = HashMap::new();
            loop {
                tick.tick().await;
                for controls in threads.all() {
                    let id = controls.id.clone();
                    if !controls.active() && !seen.contains_key(&id) {
                        continue;
                    }
                    let stalled_seen = seen.remove(&id);
                    let Ok(view) = open_view(&threads, id.clone()).await else {
                        continue;
                    };
                    // A stall shows once per quiet stretch: the view refreshes and Lucas hears it.
                    let stall = view.stalled.then(|| {
                        format!("{id}@{}", view.last_activity_at.clone().unwrap_or_default())
                    });
                    if stall.is_some() && stall != stalled_seen {
                        let _ = app.emit(CHANGED, id.clone());
                        stalled_notice(&app, &view);
                    } else if stall.is_none() && stalled_seen.is_some() {
                        let _ = app.emit(CHANGED, id.clone());
                    }
                    if let Some(stamp) = stall {
                        seen.insert(id, stamp);
                    }
                }
            }
        });
    }

    /// Spec 28: stops the open thread's agent once it has been idle long enough.
    pub fn watch_idle(self: &Arc<Self>) {
        let threads = Arc::clone(self);
        let idle = threads.deps().settings.agents.idle_stop_seconds.max(4);
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(idle / 4));
            loop {
                tick.tick().await;
                for controls in threads.all() {
                    if let Ok(mut session) = controls.session.try_lock()
                        && let Some(session) = session.as_mut()
                    {
                        session.stop_if_idle(Instant::now()).await;
                    }
                }
            }
        });
    }
}

type Shared<'a> = State<'a, Arc<Threads>>;

#[tauri::command]
pub fn main_agents(
    threads: Shared<'_>,
    project: Option<String>,
) -> Result<Vec<MainAgentChoice>, String> {
    let deps = threads.deps();
    let settings = harness_core::settings::load_for_project(
        &deps.home.join("settings.json"),
        project.as_deref().map(std::path::Path::new),
    )?;
    let mut choices = session::with_pickers(
        main_agent_choices(deps.probe.as_ref(), &deps.providers),
        &settings.pickers,
    );
    for choice in &mut choices {
        if let Err(reason) = harness_core::settings::check_provider(&settings, &choice.provider) {
            choice.available = false;
            choice.reason = Some(reason);
        }
    }
    Ok(choices)
}

/// The trust level the new-thread page preselects (setting `threads.defaultTrust`).
#[tauri::command]
pub fn default_trust(threads: Shared<'_>) -> Trust {
    threads.deps().settings.threads.default_trust
}

/// Spec 61: the sidebar's rows, pinned first, then the latest activity first.
#[tauri::command]
pub fn list_threads(threads: Shared<'_>) -> Result<Vec<ThreadRow>, String> {
    thread_rows(&threads)
}

fn thread_rows(threads: &Threads) -> Result<Vec<ThreadRow>, String> {
    let deps = threads.deps();
    let store = deps.store();
    let fold_before = sidebar::fold_before(
        std::time::SystemTime::now(),
        deps.settings.threads.fold_done_after_hours,
    );
    let metas = store.list().map_err(|error| error.to_string())?;
    let mut cache = threads
        .rows
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut rows = Vec::with_capacity(metas.len());
    for meta in metas {
        let key = RowKey {
            length: store.ledger_len(&meta.id).unwrap_or(0),
            running: threads.running(&meta.id),
            plan_revision: threads.sidebar_revision(&store, &meta.id)?,
        };
        let row = match cache.get(&meta.id) {
            Some((cached, row)) if *cached == key => ThreadRow {
                older: row.status == ThreadStatus::Done
                    && row.last_activity.as_str() < fold_before.as_str(),
                meta,
                ..row.clone()
            },
            _ => {
                let entries = store.entries(&meta.id).unwrap_or_default();
                let row =
                    sidebar::row(meta, &entries, key.plan_revision, key.running, &fold_before);
                cache.insert(row.meta.id.clone(), (key, row.clone()));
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
    if threads.running(&id) {
        return Err("stop the thread before you archive it".into());
    }
    change_meta(&threads, &id, |meta| meta.archived = true)?;
    release_copy(&threads, &id);
    Ok(())
}

/// A parallel thread's own copy goes with the thread when nothing in it can be lost.
fn release_copy(threads: &Threads, id: &str) {
    let store = threads.deps().store();
    let Some(folder) = store.meta(id).ok().and_then(|meta| meta.project) else {
        return;
    };
    let Some(root) = harness_core::worktree::thread_root(std::path::Path::new(&folder)) else {
        return;
    };
    let shared = store.list().unwrap_or_default().iter().any(|other| {
        other.id != id
            && !other.archived
            && other
                .project
                .as_deref()
                .is_some_and(|path| std::path::Path::new(path).starts_with(root))
    });
    if !shared {
        let _ = harness_core::worktree::release_thread_copy(std::path::Path::new(&folder));
    }
}

/// Spec 61: Stop from the sidebar: the turn, every worker and the agent's process.
#[tauri::command]
pub async fn stop_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    if let Some(active) = threads.controls(&id) {
        active.work_queue.revoke(&active.workers, None)?;
    }
    let (canceller, workers) = match threads.controls(&id).as_ref() {
        Some(controls) => (controls.canceller.clone(), controls.workers.clone()),
        _ => return Ok(()),
    };
    if let Some(active) = threads.controls(&id) {
        active.stopped.store(true, Ordering::SeqCst);
    }
    threads.queued.take(&id);
    let (stopped, ()) = tokio::join!(workers.stop_all(), canceller.stop_process());
    stopped?;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

impl Threads {
    fn check_hold(&self, id: &str) -> Result<(), String> {
        let open = self.controls(id).map(|c| c.hub.on_hold());
        let held = match open {
            Some(value) => value,
            None => self
                .deps()
                .store()
                .run_state(id)
                .map_err(|error| error.to_string())?
                .is_some_and(|run| run.user_paused == Some(true)),
        };
        if held {
            return Err("Resume this thread before continuing.".into());
        }
        Ok(())
    }

    async fn activate(&self, id: &str) -> Result<Arc<Controls>, String> {
        if let Some(active) = self.controls(id) {
            return Ok(active);
        }
        let session = ThreadSession::open(self.deps(), id).map_err(|e| e.to_string())?;
        Ok(self.adopt(session).await)
    }

    fn admit_existing(&self, id: &str) -> Result<(), String> {
        let project = self
            .deps()
            .store()
            .meta(id)
            .map_err(|e| e.to_string())?
            .project;
        self.admit(Some(id), project.map(PathBuf::from)).map(|_| ())
    }
}

#[tauri::command]
pub async fn pause_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    let admission = threads.admission.lock().await;
    let controls = threads.activate(&id).await?;
    controls.hub.hold(true);
    controls.work_queue.revoke(&controls.workers, None)?;
    drop(admission);
    let (cards, canceller, workers) = (&controls.cards, &controls.canceller, &controls.workers);
    cards.interrupt();
    canceller.cancel();
    let grace = Duration::from_secs(workers.settings().workers.wait_seconds);
    let (main_stopped, workers_stopped) = tokio::join!(
        tokio::time::timeout(grace, controls.session.lock()),
        workers.stop_all(),
    );
    let session = match main_stopped {
        Ok(session) => session,
        Err(_) => {
            canceller.stop_process().await;
            controls.session.lock().await
        }
    };
    let active = session
        .as_ref()
        .filter(|session| session.id() == id)
        .ok_or("Thread changed.")?;
    active.drain_checks().await;
    active.save_hold(true).map_err(|e| e.to_string())?;
    drop(session);
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    workers_stopped
}

#[tauri::command]
pub async fn resume_thread(
    threads: Shared<'_>,
    id: String,
    guidance: String,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.admit_existing(&id)?;
    let controls = threads.activate(&id).await?;
    let session = controls
        .session
        .try_lock()
        .map_err(|_| "Wait for the turn to stop.")?;
    let active = session
        .as_ref()
        .filter(|session| session.id() == id)
        .ok_or("Thread changed.")?;
    if !active.hub().on_hold() {
        return Err("This thread is not paused.".into());
    }
    if active
        .workers()
        .all()
        .iter()
        .any(|worker| !worker.state.finished())
    {
        return Err("Wait for the workers to stop before resuming.".into());
    }
    active.save_hold(false).map_err(|e| e.to_string())?;
    let message = threads.queued.resume(&id, &guidance);
    threads.run_turn_with(controls.clone(), message.text, message.attachments);
    Ok(())
}

#[tauri::command]
pub async fn undo_builder(threads: Shared<'_>, id: String, worker: String) -> Result<(), String> {
    let controls = threads.controls(&id).ok_or("Pause this thread first.")?;
    let session = controls
        .session
        .try_lock()
        .map_err(|_| "Wait for the turn to stop.")?;
    let active = session
        .as_ref()
        .filter(|session| session.id() == id)
        .ok_or("Thread changed.")?;
    if !active.hub().on_hold() {
        return Err("Pause the thread before undoing an edit.".into());
    }
    let workers = active.workers().clone();
    let label = worker.clone();
    tauri::async_runtime::spawn_blocking(move || workers.undo_builder(&worker))
        .await
        .map_err(|error| error.to_string())??;
    active.hub().record(harness_contracts::ThreadEvent::ToolUse {
        tool: "undo_builder".into(),
        arguments: label,
        result: "You reversed the accepted edit. Repeat its checks before relying on any earlier result.".into(),
    });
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
    let deps = threads.deps();
    let current = deps.store().meta(&view.meta.id).ok();
    if let Some(current) = current {
        view.meta.title = current.title;
        view.meta.pinned = current.pinned;
        view.meta.archived = current.archived;
    }
    view
}

#[tauri::command]
pub async fn work_queue(
    threads: Shared<'_>,
    id: String,
    action: harness_contracts::QueueAction,
) -> Result<harness_contracts::QueueView, String> {
    use harness_contracts::QueueAction;
    let _admission = threads.admission.lock().await;
    let controls = threads
        .controls(&id)
        .ok_or("Open the agent session before planning queued work.")?;
    match action {
        QueueAction::Show => controls
            .work_queue
            .current_view(&controls.workers, &controls.hub),
        QueueAction::Decline { token, worker } => {
            controls.work_queue.decline_builder(&token, &worker)
        }
        QueueAction::Accept { token, worker } => {
            if controls.active() {
                return Err("Wait for the thread to finish before applying changes.".into());
            }
            threads.admit_existing(&id)?;
            controls
                .work_queue
                .accept_builder(&token, &worker, &controls.workers, &controls.hub)
        }
        QueueAction::Revoke { token } => {
            controls
                .work_queue
                .revoke(&controls.workers, Some(&token))?;
            Ok(controls.work_queue.view(&controls.hub))
        }
        QueueAction::Start { .. } => {
            threads.check_hold(&id)?;
            threads.admit_existing(&id)?;
            controls
                .work_queue
                .start(action, controls.workers.clone(), controls.hub.clone())
                .map(|(view, _)| view)
        }
    }
}

#[tauri::command]
pub async fn checkpoints(
    threads: Shared<'_>,
    id: String,
    action: harness_contracts::CheckpointAction,
) -> Result<harness_contracts::CheckpointView, String> {
    use harness_contracts::CheckpointAction;
    let writing = matches!(
        action,
        CheckpointAction::Save | CheckpointAction::Restore { .. }
    );
    let _admission = if writing {
        Some(threads.admission.lock().await)
    } else {
        None
    };
    let active = if writing {
        threads
            .all()
            .into_iter()
            .filter(|c| c.active())
            .map(|c| c.directory.clone())
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    if writing && threads.running(&id) {
        return Err("Pause the thread before changing checkpoints.".into());
    }
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = deps.store().meta(&id).map_err(|e| e.to_string())?;
        let root = PathBuf::from(meta.project.ok_or("No project checkout.")?);
        harness_core::checkpoints::handle(&deps.home, &root, &id, &active, action)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn conflicts(
    threads: Shared<'_>,
) -> Result<Vec<harness_contracts::PathConflict>, String> {
    let active = threads
        .all()
        .into_iter()
        .filter(|c| c.active())
        .collect::<Vec<_>>();
    let store = threads.deps().store();
    tauri::async_runtime::spawn_blocking(move || {
        let mut projects = Vec::new();
        for control in active {
            let meta = store.meta(&control.id).map_err(|e| e.to_string())?;
            if meta.project.is_some() {
                projects.extend(control.workers.conflict_checkouts(
                    control.hub.state(),
                    harness_contracts::ConflictThread {
                        id: meta.id,
                        title: meta.title,
                    },
                ));
            }
        }
        harness_core::review::conflicts(projects)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn project_memory(
    threads: Shared<'_>,
    id: String,
    change: Option<harness_contracts::MemoryChange>,
) -> Result<harness_contracts::ProjectMemory, String> {
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = deps.store().meta(&id).map_err(|error| error.to_string())?;
        let project = PathBuf::from(meta.project.ok_or("This thread has no project.")?);
        match change {
            Some(change) => harness_core::memory::change(&deps.home, &project, &id, change),
            None => harness_core::memory::read(&deps.home, &project),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn review_artifact(
    threads: Shared<'_>,
    id: String,
    run: String,
    path: String,
) -> Result<harness_contracts::ArtifactPreview, String> {
    let deps = threads.deps();
    let live = threads.controls(&id).map(|controls| controls.hub.state());
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::review::review_artifact(&deps.store(), &id, live, &run, &path)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn thread_review(
    threads: Shared<'_>,
    id: String,
    include_diff: bool,
) -> Result<harness_contracts::ThreadReview, String> {
    let deps = threads.deps();
    let live = threads.controls(&id).map(|controls| controls.hub.state());
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::review::thread_review(&deps.store(), &id, live, include_diff)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn thread_view(
    threads: Shared<'_>,
    allowed: State<'_, crate::media::Allowed>,
    renders: State<'_, crate::render::Allowed>,
    id: String,
) -> Result<ThreadView, String> {
    let view = open_view(&threads, id)
        .await
        .map(|view| with_current_title(&threads, view))?;
    // Spec 68: the app serves exactly the files the view names.
    allowed.allow_view(&view);
    renders.allow_view(&view);
    Ok(view)
}

#[tauri::command]
pub fn render_log(
    threads: Shared<'_>,
    renders: State<'_, crate::render::Allowed>,
    thread: String,
    id: String,
    lines: Vec<String>,
) -> Result<(), String> {
    if renders.thread_for(&id).as_deref() != Some(&thread) {
        return Err("page is not in this thread".into());
    }
    let lines: Vec<String> = lines
        .into_iter()
        .take(10)
        .map(|line| line.chars().take(512).collect())
        .collect();
    if lines.is_empty() {
        return Ok(());
    }
    let event = harness_contracts::ThreadEvent::RenderLog { id, lines };
    let hub = threads
        .controls(&thread)
        .map(|controls| controls.hub.clone());
    if let Some(hub) = hub {
        hub.record(event);
    } else {
        threads
            .deps()
            .store()
            .open(&thread)
            .and_then(|mut saved| saved.append(event))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

async fn open_view(threads: &Threads, id: String) -> Result<ThreadView, String> {
    if let Some(controls) = threads.controls(&id) {
        let running = controls.busy();
        let queued = threads.queued.texts(&id);
        if let Ok(session) = controls.session.try_lock()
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
        let deps = threads.deps();
        let mut view = session::ledger_view(&deps, &id, Some((&controls.hub, running)))
            .map_err(|error| error.to_string())?;
        controls.workers.mark_restarts(&mut view);
        harness_core::view::mark_repeated_failures(
            &mut view,
            deps.settings.threads.failure_warning_count,
        );
        view.live = session::live_words(&controls.words);
        view.queued = queued;
        let waiting = controls.choice.peek();
        if let Some(choice) = waiting {
            view.meta.model = choice.model;
            view.meta.thought_level = choice.thought_level;
            view.meta.trust = choice.trust;
        }
        return Ok(view);
    }
    let mut view = session::stored_view(&threads.deps(), &id).map_err(|error| error.to_string())?;
    if let Some(block) = &mut view.run.blocked
        && block.review_state.is_some_and(|state| !state.finished())
    {
        block.review_state = Some(harness_contracts::WorkerState::Stopped);
        block.reason = session::ORPHAN_REPORT.into();
    }
    view.queued = threads.queued.texts(&id);
    Ok(view)
}

#[tauri::command]
pub async fn start_thread(
    threads: Shared<'_>,
    provider: String,
    project: Option<String>,
    message: String,
    choice: ThreadChoice,
) -> Result<String, String> {
    let _admission = threads.admission.lock().await;
    let project = project
        .filter(|path| !path.trim().is_empty())
        .map(PathBuf::from);
    if let Some(project) = &project
        && !project.is_dir()
    {
        return Err(format!("{} is not a folder", project.display()));
    }
    let project = threads.admit(None, project)?;
    let session = ThreadSession::create(threads.deps(), &provider, project, &message, choice)
        .map_err(|error| error.to_string())?;
    let id = session.id();
    let controls = threads.adopt(session).await;
    threads.run_turn_with(controls, message, Vec::new());
    Ok(id)
}

#[tauri::command]
pub async fn send_message(
    threads: Shared<'_>,
    id: String,
    message: String,
    attachments: Option<Vec<MediaFile>>,
    other: Option<bool>,
) -> Result<(), String> {
    let admission = threads.admission.lock().await;
    threads.check_hold(&id)?;
    let attachments = attachments.unwrap_or_default();
    threads.admit_existing(&id)?;
    let controls = threads.activate(&id).await?;
    if controls.busy() {
        drop(admission);
        // Spec 73: Send goes into the running turn or waits, as `threads.followUp` says;
        // Ctrl+Enter (`other`) does the other.
        let steer = (threads.deps().settings.threads.follow_up == FollowUp::Steer)
            != other.unwrap_or(false);
        if steer
            && controls
                .steerer
                .steer(message.clone(), attachments.clone())
                .await
        {
            return Ok(());
        }
        // The message waits and goes as the next turn.
        threads.queued.push(
            &id,
            Queued {
                text: message,
                attachments,
            },
        );
        let _admission = threads.admission.lock().await;
        threads.admit_existing(&id)?;
        threads.send_waiting(threads.activate(&id).await?);
        if let Some(notify) = &threads.deps().notify {
            notify(&id);
        }
        return Ok(());
    }
    threads.run_turn_with(controls, message, attachments);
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
    let Some(controls) = threads.controls(&id) else {
        return session::change_stored_choice(&threads.deps(), &id, choice)
            .map_err(|error| error.to_string());
    };
    controls.choice.set(choice);
    // When no turn holds the session, the choice is saved now; otherwise the next turn takes it.
    if let Ok(mut session) = controls.session.try_lock()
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
pub fn stop_turn(threads: Shared<'_>, id: String) -> Vec<String> {
    // Stop means stop: waiting messages do not start a new turn but go back to the composer.
    let controls = threads.controls(&id);
    let Some(active) = controls.as_ref() else {
        return Vec::new();
    };
    let waiting = threads.queued.take(&active.id);
    active.stopped.store(true, Ordering::SeqCst);
    if let Some(worker) = active.hub.state().blocked.and_then(|block| block.worker) {
        let _ = active.workers.stop(&worker);
    }
    active.canceller.cancel();
    waiting.into_iter().map(|queued| queued.text).collect()
}

/// Spec 69, 73: Lucas sends his waiting messages now: into the running turn when the agent
/// takes them there, otherwise the turn stops and they go at once.
#[tauri::command]
pub async fn steer_turn(threads: Shared<'_>, id: String) -> Result<(), String> {
    let Some(controls) = threads.controls(&id) else {
        return Ok(());
    };
    threads.check_hold(&id)?;
    let waiting = threads.queued.take(&id);
    if waiting.is_empty() {
        return Ok(());
    }
    let message = waiting
        .iter()
        .map(|queued| queued.text.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    let attachments: Vec<MediaFile> = waiting
        .iter()
        .flat_map(|queued| queued.attachments.clone())
        .collect();
    if controls.steerer.steer(message, attachments).await {
        return Ok(());
    }
    // Put back in front of anything sent meanwhile, in the order Lucas wrote them.
    {
        let mut queues = threads.queued.lock();
        let queue = queues.entry(id.clone()).or_default();
        queue.splice(0..0, waiting);
    }
    let _admission = threads.admission.lock().await;
    if controls.busy() {
        controls.canceller.cancel();
    } else {
        threads.admit_existing(&id)?;
        threads.send_waiting(controls);
    }
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

/// Spec 69: a waiting message is taken back, to edit or drop; its text is returned.
#[tauri::command]
pub fn unqueue_message(threads: Shared<'_>, id: String, index: usize) -> Option<String> {
    let mut queues = threads.queued.lock();
    let queue = queues.get_mut(&id)?;
    let taken = (index < queue.len()).then(|| queue.remove(index).text);
    drop(queues);
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    taken
}

/// Spec 71: Lucas's words for one worker of the open thread.
#[tauri::command]
pub fn message_worker(
    threads: Shared<'_>,
    id: String,
    worker: String,
    text: String,
) -> Result<(), String> {
    match threads.controls(&id).as_ref() {
        Some(controls) => controls.workers.message(&worker, &text),
        _ => Err("the thread is not open, so it has no running workers".into()),
    }
}

#[tauri::command]
pub async fn start_review(threads: Shared<'_>, id: String) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.check_hold(&id)?;
    if threads.running(&id) {
        return Err("Wait for this thread to finish its current work.".into());
    }
    threads.admit_existing(&id)?;
    let controls = threads.activate(&id).await?;
    let mut session = controls
        .session
        .try_lock()
        .map_err(|_| "The thread is busy.")?;
    session.as_mut().ok_or("Thread changed.")?.start_review()?;
    drop(session);
    threads.schedule(controls, None);
    if let Some(notify) = threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

/// Spec 71: runs a worker's task again, on another model or the role's.
#[tauri::command]
pub async fn restart_worker(
    threads: Shared<'_>,
    id: String,
    worker: String,
    model: Option<String>,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.admit_existing(&id)?;
    threads.check_hold(&id)?;
    let Some(controls) = threads.controls(&id) else {
        return Err("open the thread first; its workers run only while it is open".into());
    };
    if controls.hub.state().phase == harness_contracts::RunPhase::Ended {
        return Err("the run has ended; ask the main agent for new work instead".into());
    }
    controls
        .workers
        .restart(&worker, model.filter(|model| !model.is_empty()))
        .map(|_| ())
}

/// Spec 71: the main agent goes on in a fresh session that reads the latest messages first.
#[tauri::command]
pub async fn compact_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.check_session_change(&id)?;
    let session = ThreadSession::compact(threads.deps(), &id).map_err(|error| error.to_string())?;
    threads.adopt(session).await;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

/// Stops one worker of the open thread; its row then reads stopped.
#[tauri::command]
pub fn stop_worker(threads: Shared<'_>, id: String, worker: String) -> Result<(), String> {
    match threads.controls(&id).as_ref() {
        Some(controls) => controls.workers.stop(&worker),
        _ => Err("the thread is not open, so it has no running workers".into()),
    }
}

/// Spec 56: one sample of Harness and the open thread's agent processes.
#[tauri::command]
pub fn resources(threads: Shared<'_>) -> Resources {
    let deps = threads.deps();
    let mut targets = vec![Target::harness()];
    let titles = deps
        .store()
        .list()
        .unwrap_or_default()
        .into_iter()
        .map(|meta| (meta.id, meta.title))
        .collect::<HashMap<_, _>>();
    for controls in threads.all() {
        let title = titles.get(&controls.id).cloned();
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
    let (canceller, workers) = match threads.controls(&thread) {
        Some(controls) => (controls.canceller.clone(), controls.workers.clone()),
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
    let hub = threads.controls(&id).map(|controls| controls.hub.clone());
    session::undo_setting(&threads.deps(), &id, change, hub.as_ref())
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Spec 70: the playbooks the composer offers after `/`.
#[tauri::command]
pub fn playbook_commands(threads: Shared<'_>) -> Vec<harness_contracts::PlaybookCommand> {
    session::playbook_commands(&threads.deps())
}

/// Spec 70: a new thread with the same project, main agent, picks and first message.
#[tauri::command]
pub async fn rerun_thread(threads: Shared<'_>, id: String) -> Result<String, String> {
    let _admission = threads.admission.lock().await;
    let store = threads.deps().store();
    let meta = store.meta(&id).map_err(|error| error.to_string())?;
    let entries = store.entries(&id).map_err(|error| error.to_string())?;
    let (message, attachments) = entries
        .iter()
        .find_map(|entry| match &entry.event {
            harness_contracts::ThreadEvent::UserMessage { text, attachments }
                if entry.worker.is_none() =>
            {
                Some((text.clone(), attachments.clone()))
            }
            _ => None,
        })
        .ok_or("the thread has no first message to run again")?;
    let choice = ThreadChoice {
        model: meta.model,
        thought_level: meta.thought_level,
        trust: meta.trust,
    };
    let project = meta.project.map(PathBuf::from);
    let project = threads.admit(None, project)?;
    let session = ThreadSession::create(threads.deps(), &meta.provider, project, &message, choice)
        .map_err(|error| error.to_string())?;
    let new_id = session.id();
    let controls = threads.adopt(session).await;
    threads.run_turn_with(controls, message, attachments);
    Ok(new_id)
}

/// Spec 70: the thread goes on with another main agent, which reads the latest messages first.
#[tauri::command]
pub async fn switch_main_agent(
    threads: Shared<'_>,
    id: String,
    provider: String,
    model: Option<String>,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.check_session_change(&id)?;
    let session = ThreadSession::switch_main_agent(
        threads.deps(),
        &id,
        &provider,
        model.filter(|model| !model.is_empty()),
    )
    .map_err(|error| error.to_string())?;
    threads.adopt(session).await;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

/// Spec 69: Lucas closes a question without answering it.
#[tauri::command]
pub fn dismiss_card(threads: Shared<'_>, id: String, card: String) -> Result<(), String> {
    let open = threads.controls(&id).map(|controls| controls.cards.clone());
    match open {
        Some(cards) => cards.dismiss(&card),
        // Nothing waits in a thread that is not open: the card is only marked closed.
        None => {
            let deps = threads.deps();
            deps.store()
                .open(&id)
                .and_then(|mut thread| {
                    thread.append(harness_contracts::ThreadEvent::CardAnswer {
                        id: card,
                        answer: session::DISMISSED.to_owned(),
                        auto: false,
                    })
                })
                .map(|_| ())
                .map_err(|error| error.to_string())?;
            if let Some(notify) = &deps.notify {
                notify(&id);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn answer_card(
    threads: Shared<'_>,
    id: String,
    card: String,
    answer: String,
) -> Result<(), String> {
    answer_card_in(&threads, id, card, answer).await
}

async fn answer_card_in(
    threads: &Threads,
    id: String,
    card: String,
    answer: String,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.check_hold(&id)?;
    threads.admit_existing(&id)?;
    let controls = threads.activate(&id).await?;
    if let session::Answered::AsMessage(message) = controls.cards.answer(&card, &answer) {
        threads.queued.push(
            &id,
            Queued {
                text: message,
                attachments: Vec::new(),
            },
        );
        threads.send_waiting(controls);
    }
    Ok(())
}

#[tauri::command]
pub fn provider_versions(threads: Shared<'_>) -> Vec<ProviderVersion> {
    let catalog = threads
        .catalog
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    catalog
        .targets
        .iter()
        .map(|def| catalog.versions.view(def))
        .collect()
}

#[tauri::command]
pub fn probe_matrix(threads: Shared<'_>) -> Option<CapabilityMatrix> {
    threads
        .deps
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .probe
        .clone()
}

#[tauri::command]
pub async fn sync_providers(
    app: AppHandle,
    threads: Shared<'_>,
    provider: Option<String>,
    action: VersionAction,
) -> Result<Option<CapabilityMatrix>, String> {
    threads.update_versions(&app, provider, Some(action)).await
}

#[tauri::command]
pub async fn run_probe(
    app: AppHandle,
    threads: Shared<'_>,
    provider: Option<String>,
) -> Result<CapabilityMatrix, String> {
    threads
        .update_versions(&app, provider, None)
        .await?
        .ok_or_else(|| "No providers to check".into())
}

impl Threads {
    fn publish(
        &self,
        app: &AppHandle,
        catalog: &ProviderCatalog,
        home: &std::path::Path,
    ) -> Result<(), String> {
        catalog.versions.save(home)?;
        let (providers, probe) = catalog.versions.snapshot(&catalog.targets);
        {
            let mut deps = self
                .deps
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            deps.providers = providers;
            deps.probe = probe;
        }
        *self
            .catalog
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = catalog.clone();
        let _ = app.emit("provider-versions-changed", ());
        Ok(())
    }

    async fn update_versions(
        &self,
        app: &AppHandle,
        provider: Option<String>,
        action: Option<VersionAction>,
    ) -> Result<Option<CapabilityMatrix>, String> {
        let _guard = if action == Some(VersionAction::Background) {
            // Installation can finish during a probe. Recheck the latest catalog when it finishes.
            self.probing.lock().await
        } else {
            self.probing
                .try_lock()
                .map_err(|_| "a probe is already running")?
        };
        let deps = self.deps();
        let mut catalog = self
            .catalog
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some(action) = action
            && !matches!(action, VersionAction::Sync | VersionAction::Background)
        {
            catalog.change_version(&deps.home, provider.as_deref(), action, |state| {
                self.publish(app, state, &deps.home)
            })?;
        } else {
            let log = |line: &str| {
                let _ = app.emit(PROBE_PROGRESS, line.to_owned());
            };
            let deps = &deps;
            catalog
                .run_checks(
                    &deps.home,
                    provider.as_deref(),
                    action,
                    |launch| async move {
                        probe::probe_provider(&launch, &deps.settings.probe, &deps.mcp, &log).await
                    },
                    |catalog| self.publish(app, catalog, &deps.home),
                )
                .await?;
        }
        Ok(self.deps().probe)
    }
}

/// Spec 69 and 70: a Windows notification when a thread stops running and waits for Lucas, is
/// stuck, or is done, while the window is not in front. It says what happened in the thread's
/// own words, and a question with few options can be answered from it.
fn notice(app: &AppHandle, id: &str) {
    let Some(threads) = app.try_state::<Arc<Threads>>() else {
        return;
    };
    let (store, enabled, buttons) = {
        let deps = threads
            .deps
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        (
            deps.store(),
            deps.settings.threads.notify,
            deps.settings.threads.notify_buttons as usize,
        )
    };
    let in_front = app
        .get_webview_window("main")
        .and_then(|window| window.is_focused().ok())
        .unwrap_or(false);
    // While Lucas looks at the window nothing is read: he sees the change himself.
    if in_front || !enabled {
        threads
            .notices
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(id);
        return;
    }
    let Ok(meta) = store.meta(id) else {
        return;
    };
    let running = threads.running(id);
    let entries = store.entries(id).unwrap_or_default();
    let Ok(revision) = threads.sidebar_revision(&store, id) else {
        return;
    };
    let row = sidebar::row(meta, &entries, revision, running, "");
    let status = row.status;
    let before = threads
        .notices
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(id.to_owned(), status);
    if status == ThreadStatus::Running || before.is_none_or(|before| before == status) {
        return;
    }
    let shown = Notice::of(&row, &entries, buttons);
    shown.show(app);
}

/// What a notification says, and the answers it offers as buttons.
#[cfg_attr(not(windows), allow(dead_code))]
struct Notice {
    thread: String,
    title: String,
    body: String,
    /// The open question's id and its options, when it has few enough to be buttons.
    card: Option<(String, Vec<String>)>,
}

impl Notice {
    fn of(row: &ThreadRow, entries: &[harness_contracts::LedgerEntry], buttons: usize) -> Self {
        use harness_contracts::ThreadEvent;
        let main = || entries.iter().rev().filter(|entry| entry.worker.is_none());
        let short = |text: &str| -> String {
            let line = text
                .lines()
                .map(|line| line.trim().trim_start_matches(['#', '*', '-', '>', ' ']))
                .find(|line| !line.is_empty())
                .unwrap_or_default()
                .replace(['*', '`'], "");
            if line.chars().count() > 160 {
                format!("{}…", line.chars().take(159).collect::<String>())
            } else {
                line
            }
        };
        let (body, card) = match row.status {
            ThreadStatus::Waiting => match row.decisions.as_ref().and_then(|cards| cards.last()) {
                Some(decision) => (
                    short(&decision.question),
                    (!decision.options.is_empty() && decision.options.len() <= buttons)
                        .then(|| (decision.id.clone(), decision.options.clone())),
                ),
                None => ("Has a question for you".to_owned(), None),
            },
            ThreadStatus::Blocked => (
                "Verification is waiting for your attention.".to_owned(),
                None,
            ),
            ThreadStatus::Stuck => (
                main()
                    .find_map(|entry| match &entry.event {
                        ThreadEvent::Error { message } => {
                            Some(format!("Stopped: {}", short(message)))
                        }
                        _ => None,
                    })
                    .unwrap_or_else(|| "Stopped on an error".to_owned()),
                None,
            ),
            _ => (
                main()
                    .find_map(|entry| match &entry.event {
                        ThreadEvent::AgentMessage { text } if !text.trim().is_empty() => {
                            Some(short(text))
                        }
                        _ => None,
                    })
                    .unwrap_or_else(|| "Done".to_owned()),
                None,
            ),
        };
        Self {
            thread: row.meta.id.clone(),
            title: row.meta.title.clone(),
            body,
            card,
        }
    }

    /// On Windows a toast with the answers as buttons; a click on the toast itself opens the
    /// thread.
    #[cfg(windows)]
    fn show(self, app: &AppHandle) {
        use tauri_winrt_notification::Toast;
        let mut toast = Toast::new(&app.config().identifier)
            .title(&self.title)
            .text1(&self.body);
        if let Some((card, options)) = &self.card {
            for option in options {
                toast = toast.add_button(option, &format!("{card}\u{1f}{option}"));
            }
        }
        let app = app.clone();
        let thread = self.thread.clone();
        let toast = toast.on_activated(move |action| {
            match action.and_then(|action| {
                action
                    .split_once('\u{1f}')
                    .map(|(card, option)| (card.to_owned(), option.to_owned()))
            }) {
                Some((card, option)) => answer_from_notice(&app, thread.clone(), card, option),
                None => open_from_notice(&app, &thread),
            }
            Ok(())
        });
        if let Err(error) = toast.show() {
            eprintln!("notification failed: {error}");
        }
    }

    #[cfg(not(windows))]
    fn show(self, app: &AppHandle) {
        use tauri_plugin_notification::NotificationExt;
        let _ = app
            .notification()
            .builder()
            .title(self.title)
            .body(self.body)
            .show();
    }
}

/// Spec 70: a click on a notification brings the window forward on that thread.
#[cfg_attr(not(windows), allow(dead_code))]
fn open_from_notice(app: &AppHandle, thread: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit(OPEN, thread.to_owned());
}

/// Spec 70: an answer picked on a notification, as if picked on the card.
#[cfg_attr(not(windows), allow(dead_code))]
fn answer_from_notice(app: &AppHandle, thread: String, card: String, answer: String) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(threads) = app.try_state::<Arc<Threads>>() else {
            return;
        };
        let threads = Arc::clone(&threads);
        if let Err(error) = answer_card_in(&threads, thread, card, answer).await {
            eprintln!("answer from the notification failed: {error}");
        }
    });
}

/// Spec 71: the notification for a thread that seems stuck.
fn stalled_notice(app: &AppHandle, view: &ThreadView) {
    let Some(threads) = app.try_state::<Arc<Threads>>() else {
        return;
    };
    if !threads.deps().settings.threads.notify {
        return;
    }
    let in_front = app
        .get_webview_window("main")
        .and_then(|window| window.is_focused().ok())
        .unwrap_or(false);
    if in_front {
        return;
    }
    let minutes = threads.deps().settings.threads.stall_minutes;
    Notice {
        thread: view.meta.id.clone(),
        title: view.meta.title.clone(),
        body: format!("Nothing has happened for {minutes} minutes. It may be stuck."),
        card: None,
    }
    .show(app);
}

/// Starts the thread service; the app runs without threads if it cannot.
pub fn install(app: &tauri::App, settings: Settings) {
    let handle = app.handle().clone();
    match tauri::async_runtime::block_on(Threads::start(handle, settings)) {
        Ok(threads) => {
            threads.watch_idle();
            threads.watch_clock(app.handle().clone());
            app.manage(threads);
        }
        Err(error) => eprintln!("threads are unavailable: {error}"),
    }
}

#[cfg(test)]
mod queue_tests {
    use super::*;
    use harness_contracts::MediaKind;

    fn ready(launch: &ProviderDefinition) -> ProviderReport {
        serde_json::from_value(serde_json::json!({
            "provider": launch.id, "launchId": harness_core::versions::launch_id(launch),
            "command": launch.command, "status": "ready", "statusDetail": "",
            "loadSession": false, "modes": [], "gateMode": "guarded",
            "checks": [{"id":"mcpTool","title":"MCP","status":"pass","detail":""}]
        }))
        .unwrap()
    }

    fn install_fixture(
        home: &std::path::Path,
        package: &str,
        version: &str,
    ) -> Result<PathBuf, String> {
        let root = harness_core::adapters::folder(home, package, version)
            .join("node_modules")
            .join(package);
        std::fs::create_dir_all(&root).unwrap();
        let entry = root.join("index.js");
        std::fs::write(&entry, "").unwrap();
        std::fs::write(
            root.join("package.json"),
            serde_json::json!({"version":version,"bin":"index.js"}).to_string(),
        )
        .unwrap();
        Ok(entry)
    }

    #[test]
    fn activation_rejects_a_missing_candidate_and_publishes_the_current_launch() {
        check_missing_destination(VersionAction::Activate);
    }

    #[test]
    fn rollback_rejects_a_missing_previous_version_and_publishes_the_current_launch() {
        check_missing_destination(VersionAction::Rollback);
    }

    fn check_missing_destination(action: VersionAction) {
        use harness_contracts::VersionState;
        use harness_core::adapters;

        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let old = providers::builtin().remove(0);
        let (package, version) = adapters::npm_package(&old).unwrap();
        let mut new = old.clone();
        new.args[1] = format!("{package}@9.9.9");
        let old_entry = install_fixture(home, &package, &version).unwrap();
        let new_entry = install_fixture(home, &package, "9.9.9").unwrap();
        let mut catalog = ProviderCatalog {
            targets: vec![new.clone()],
            versions: Versions::default(),
        };
        let launches = adapters::resolve(home, &[old.clone(), new.clone()]);
        for (def, launch) in [&old, &new].into_iter().zip(&launches) {
            assert_eq!(launch.command, "node");
            assert!(catalog.versions.record(def, launch, ready(launch), "today"));
        }
        let (missing, active) = if action == VersionAction::Rollback {
            catalog
                .change_version(home, Some(&new.id), VersionAction::Activate, |_| Ok(()))
                .unwrap();
            assert_eq!(catalog.versions.view(&new).previous, Some(version));
            (old_entry, &launches[1])
        } else {
            assert_eq!(catalog.versions.view(&new).state, VersionState::Verified);
            (new_entry, &launches[0])
        };
        std::fs::rename(missing, home.join("uninstalled.js")).unwrap();
        let mut published = None;
        let result = catalog.change_version(home, Some(&new.id), action, |state| {
            published = Some(state.clone());
            Ok(())
        });
        assert!(result.is_err());
        let desktop = published.expect("a refused switch must publish the corrected state");
        let view = desktop.versions.view(&new);
        assert!(view.previous.is_none());
        assert!(!view.pinned);
        assert_eq!(
            view.state,
            if action == VersionAction::Rollback {
                VersionState::Current
            } else {
                VersionState::Pending
            }
        );
        let (providers, matrix) = desktop.versions.snapshot(&desktop.targets);
        assert_eq!(providers, std::slice::from_ref(active));
        assert_eq!(matrix.unwrap().providers, [ready(active)]);
    }

    #[tokio::test]
    async fn manual_probe_keeps_the_pin_when_the_installed_launch_disappears() {
        use harness_core::adapters;
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let selected = providers::builtin().remove(0);
        let (package, version) = adapters::npm_package(&selected).unwrap();
        let entry = install_fixture(home, &package, &version).unwrap();
        let node = adapters::resolve(home, std::slice::from_ref(&selected)).remove(0);
        assert_eq!(node.command, "node");
        let mut versions = Versions::default();
        assert!(versions.record(&selected, &node, ready(&node), "today"));
        versions.change(&selected, VersionAction::Pin).unwrap();
        let mut upgrade = selected.clone();
        upgrade.args[1] = format!("{package}@9.9.9");
        let desktop = ProviderCatalog {
            targets: vec![upgrade.clone()],
            versions,
        };
        std::fs::rename(entry, home.join("uninstalled.js")).unwrap();

        for provider in [Some(selected.id.as_str()), None] {
            let mut published = None;
            desktop
                .clone()
                .run_checks(
                    home,
                    provider,
                    None,
                    |launch| {
                        assert_eq!(launch, selected);
                        let mut failed = ready(&launch);
                        failed.gate_mode = None;
                        std::future::ready(failed)
                    },
                    |catalog| {
                        published = Some(catalog.clone());
                        Ok(())
                    },
                )
                .await
                .unwrap();
            let catalog = published.unwrap();
            let view = catalog.versions.view(&upgrade);
            assert!(view.pinned);
            assert!(view.active.is_none());
            assert!(view.problem.is_some());
            assert_eq!(
                catalog.versions.installation_targets(&catalog.targets),
                std::slice::from_ref(&selected)
            );
        }
    }

    #[tokio::test]
    async fn restart_reinstalls_the_missing_pinned_version_instead_of_the_configured_upgrade() {
        check_pinned_restart(false).await;
    }

    #[tokio::test]
    async fn reinstall_publishes_the_restored_pin_without_a_probe_after_fallback_failure() {
        check_pinned_restart(true).await;
    }

    fn restart_without_installation(
        home: &std::path::Path,
        pinned: bool,
    ) -> (ProviderDefinition, ProviderCatalog) {
        use harness_core::adapters;

        let selected = providers::builtin().remove(0);
        let (package, version) = adapters::npm_package(&selected).unwrap();
        let mut upgrade = selected.clone();
        upgrade.args[1] = format!("{package}@9.9.9");
        let targets = vec![upgrade];

        let entry = install_fixture(home, &package, &version).unwrap();
        let node = adapters::resolve(home, std::slice::from_ref(&selected)).remove(0);
        assert_eq!(node.command, "node");
        let mut saved = Versions::default();
        assert!(saved.record(&selected, &node, ready(&node), "yesterday"));
        if pinned {
            saved.change(&selected, VersionAction::Pin).unwrap();
        }
        saved.save(home).unwrap();
        std::fs::rename(entry, home.join("uninstalled.js")).unwrap();

        let versions = Versions::load(home, &targets, None).unwrap();
        (selected, ProviderCatalog { targets, versions })
    }

    #[tokio::test]
    async fn unpinned_restart_retries_the_selected_version_after_a_failed_fallback() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let (selected, mut catalog) = restart_without_installation(home, false);
        let upgrade = catalog.targets[0].clone();
        let mut checked = Vec::new();
        for fail in [true, false] {
            catalog
                .run_checks(
                    home,
                    None,
                    Some(VersionAction::Background),
                    |launch| {
                        let mut report = ready(&launch);
                        if fail {
                            report.gate_mode = None;
                        }
                        checked.push(launch);
                        std::future::ready(report)
                    },
                    |state| state.versions.save(home),
                )
                .await
                .unwrap();
            catalog.versions = Versions::load(home, &catalog.targets, None).unwrap();
            let view = catalog.versions.view(&upgrade);
            assert!(!view.pinned);
            if fail {
                assert!(view.active.is_none());
                assert_eq!(catalog.versions.active_launch(&upgrade), selected);
            }
        }
        assert_eq!(checked, [selected.clone(), selected.clone(), upgrade]);
        let (launches, matrix) = catalog.versions.snapshot(&catalog.targets);
        assert_eq!(matrix.unwrap().providers, [ready(&selected)]);
        assert_eq!(launches, [selected]);
    }

    #[tokio::test]
    async fn explicit_sync_verifies_an_upgrade_when_the_selected_fallback_fails_twice() {
        use harness_contracts::VersionState;

        for sync_all in [false, true] {
            let home = tempfile::tempdir().unwrap();
            let home = home.path();
            let (selected, mut catalog) = restart_without_installation(home, false);
            let upgrade = catalog.targets[0].clone();
            std::fs::write(
                home.join("providers.json"),
                serde_json::to_vec(&catalog.targets).unwrap(),
            )
            .unwrap();
            let mut checked = Vec::new();
            for action in [VersionAction::Background, VersionAction::Sync] {
                catalog
                    .run_checks(
                        home,
                        (!sync_all).then_some(selected.id.as_str()),
                        Some(action),
                        |launch| {
                            let mut report = ready(&launch);
                            if launch == selected {
                                report.gate_mode = None;
                            }
                            if launch.id == selected.id {
                                checked.push(launch);
                            }
                            std::future::ready(report)
                        },
                        |state| state.versions.save(home),
                    )
                    .await
                    .unwrap();
            }
            assert_eq!(
                checked,
                [selected.clone(), selected.clone(), upgrade.clone()]
            );
            let view = catalog.versions.view(&upgrade);
            assert!(view.active.is_none());
            assert_eq!(catalog.versions.active_launch(&upgrade), selected);
            assert_eq!(view.state, VersionState::Verified);
            catalog
                .change_version(
                    home,
                    Some(&selected.id),
                    VersionAction::Activate,
                    |_| Ok(()),
                )
                .unwrap();
            assert_eq!(catalog.versions.active_launch(&upgrade), upgrade);
        }
    }

    async fn check_pinned_restart(fail_fallback: bool) {
        use harness_core::adapters;

        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let (selected, mut catalog) = restart_without_installation(home, true);
        let upgrade = catalog.targets[0].clone();
        let (package, version) = adapters::npm_package(&selected).unwrap();
        let install = catalog.versions.installation_targets(&catalog.targets);
        assert_eq!(install, std::slice::from_ref(&selected));
        let (launches, matrix) = catalog.versions.snapshot(&catalog.targets);
        assert_eq!(launches, std::slice::from_ref(&selected));
        assert!(matrix.is_none());
        let mut desktop = catalog.clone();
        let mut checked = Vec::new();
        let mut probe = |launch: ProviderDefinition| {
            let mut report = ready(&launch);
            if fail_fallback && launch == selected {
                report.gate_mode = None;
            }
            checked.push(launch);
            std::future::ready(report)
        };
        catalog
            .run_checks(
                home,
                None,
                Some(VersionAction::Background),
                &mut probe,
                |state| {
                    desktop = state.clone();
                    Ok(())
                },
            )
            .await
            .unwrap();
        assert_eq!(
            desktop.versions.view(&upgrade).problem.is_some(),
            fail_fallback
        );

        let mut pending = Vec::new();
        let errors =
            adapters::install_missing(home, &install, install_fixture, |id| pending.push(id));
        assert!(errors.is_empty());
        assert_eq!(pending, std::slice::from_ref(&selected.id));
        let node = adapters::resolve(home, std::slice::from_ref(&selected)).remove(0);
        assert_eq!(node.command, "node");
        desktop
            .clone()
            .run_checks(
                home,
                Some(&pending[0]),
                Some(VersionAction::Background),
                &mut probe,
                |state| {
                    desktop = state.clone();
                    Ok(())
                },
            )
            .await
            .unwrap();
        if fail_fallback {
            assert_eq!(checked, [selected]);
        } else {
            assert_eq!(checked, [selected, node.clone()]);
        }
        assert!(adapters::entry(home, &package, "9.9.9").is_none());
        let view = desktop.versions.view(&upgrade);
        assert!(view.pinned);
        assert_eq!(view.active, Some(version));
        assert!(view.problem.is_none());
        let (launches, matrix) = desktop.versions.snapshot(&desktop.targets);
        assert_eq!(launches, std::slice::from_ref(&node));
        assert_eq!(matrix.unwrap().providers, [ready(&node)]);
        desktop
            .run_checks(
                home,
                None,
                Some(VersionAction::Background),
                |launch| std::future::ready(ready(&launch)),
                |_| panic!("unchanged background pass should not publish"),
            )
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn shared_installation_after_first_background_pass_checks_both_providers() {
        use harness_core::adapters;
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let first = providers::builtin().remove(0);
        let mut second = first.clone();
        second.id = "claude-work".into();
        second.args.push("--work".into());
        let mut catalog = ProviderCatalog {
            targets: vec![first, second],
            versions: Versions::default(),
        };
        let mut launches = Vec::new();
        let mut probe = |launch: ProviderDefinition| {
            let report = ready(&launch);
            launches.push(launch);
            std::future::ready(report)
        };
        catalog
            .run_checks(
                home,
                None,
                Some(VersionAction::Background),
                &mut probe,
                |_| Ok(()),
            )
            .await
            .unwrap();
        assert_eq!(
            catalog.versions.snapshot(&catalog.targets).0,
            catalog.targets
        );

        let mut pending = Vec::new();
        let mut installs = 0;
        let errors = adapters::install_missing(
            home,
            &catalog.targets,
            |home, package, version| {
                installs += 1;
                install_fixture(home, package, version)
            },
            |id| pending.push(id),
        );
        assert!(errors.is_empty());
        assert_eq!(installs, 1);
        assert_eq!(pending, ["claude", "claude-work"]);
        for id in pending {
            catalog
                .run_checks(
                    home,
                    Some(&id),
                    Some(VersionAction::Background),
                    &mut probe,
                    |_| Ok(()),
                )
                .await
                .unwrap();
        }

        let nodes = adapters::resolve(home, &catalog.targets);
        assert!(nodes.iter().all(|launch| launch.command == "node"));
        assert_eq!(launches, [catalog.targets.clone(), nodes.clone()].concat());
        let (providers, matrix) = catalog.versions.snapshot(&catalog.targets);
        assert_eq!(providers, nodes);
        assert_eq!(
            matrix.unwrap().providers,
            nodes.iter().map(ready).collect::<Vec<_>>()
        );
        let errors = adapters::install_missing(home, &catalog.targets, install_fixture, |_| {
            panic!("already installed")
        });
        assert!(errors.is_empty());
    }

    #[tokio::test]
    async fn background_checks_installation_after_catalog_load_before_pending_upgrade() {
        use harness_contracts::VersionState;
        use harness_core::adapters;

        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let old = providers::builtin().remove(0);
        let (package, version) = adapters::npm_package(&old).unwrap();
        let mut new = old.clone();
        new.args[1] = format!("{package}@9.9.9");
        let mut saved = Versions::default();
        assert!(saved.record(&old, &old, ready(&old), "yesterday"));
        saved.save(home).unwrap();

        let targets = vec![new.clone()];
        let versions = Versions::load(home, &targets, None).unwrap();
        let mut catalog = ProviderCatalog { targets, versions };
        install_fixture(home, &package, &version).unwrap();
        let node = adapters::resolve(home, &[old]).remove(0);
        assert_eq!(node.command, "node");
        for expected in [vec![node.clone(), new.clone()], Vec::new()] {
            let mut launches = Vec::new();
            catalog
                .run_checks(
                    home,
                    None,
                    Some(VersionAction::Background),
                    |launch| {
                        let report = ready(&launch);
                        launches.push(launch);
                        std::future::ready(report)
                    },
                    |_| Ok(()),
                )
                .await
                .unwrap();
            assert_eq!(launches, expected);
            assert_eq!(
                catalog.versions.snapshot(&catalog.targets).0,
                std::slice::from_ref(&node)
            );
            assert_eq!(catalog.versions.view(&new).state, VersionState::Verified);
        }
    }

    #[test]
    fn sync_reloads_one_or_all_targets_without_losing_the_last_valid_configuration() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join("providers.json");
        let initial = read_providers(home.path()).unwrap();
        let mut catalog = ProviderCatalog {
            targets: initial.clone(),
            versions: Versions::default(),
        };
        let mut changed = initial.clone();
        changed[0].args[1] = "@agentclientprotocol/claude-agent-acp@9.9.9".into();
        changed[1].args[1] = "@agentclientprotocol/codex-acp@8.8.8".into();
        std::fs::write(&file, serde_json::to_vec(&changed).unwrap()).unwrap();
        catalog.reload(home.path(), Some("codex")).unwrap();
        assert_eq!(catalog.targets[0], initial[0]);
        assert_eq!(catalog.targets[1], changed[1]);
        catalog.reload(home.path(), None).unwrap();
        assert_eq!(catalog.targets, changed);
        std::fs::write(&file, "{").unwrap();
        assert!(catalog.reload(home.path(), None).is_err());
        assert_eq!(catalog.targets, changed);
    }

    fn message(text: &str) -> Queued {
        Queued {
            text: text.into(),
            attachments: Vec::new(),
        }
    }

    async fn test_threads() -> (tempfile::TempDir, SessionDeps, Threads) {
        let home = tempfile::tempdir().unwrap();
        let work = home.path().join("skills/work");
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("SKILL.md"), "# Work").unwrap();
        let mut settings = Settings::default();
        assert_eq!(settings.threads.max_parallel, 3);
        settings.agent_os.path = Some(home.path().display().to_string());
        settings.threads.max_parallel = 2;
        std::fs::write(
            home.path().join("settings.json"),
            serde_json::to_vec(&settings).unwrap(),
        )
        .unwrap();
        let deps = SessionDeps {
            home: home.path().to_owned(),
            mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
            settings,
            providers: vec![ProviderDefinition {
                id: "fake".into(),
                command: "unused".into(),
                args: vec![],
                env: Default::default(),
                login_hint: None,
            }],
            probe: None,
            notify: None,
            live: None,
        };
        let threads = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
        (home, deps, threads)
    }

    #[tokio::test]
    async fn busy_view_uses_the_new_run_before_its_first_save() {
        use harness_contracts::{RunPhase, RunState, ThreadEvent};
        let (_home, deps, threads) = test_threads().await;
        let mut thread = deps.store().create("busy", "fake", None).unwrap();
        let id = thread.meta().id.clone();
        let state = RunState {
            phase: RunPhase::Ended,
            plan_revision: 2,
            ..Default::default()
        };
        thread.save_run_state(&state).unwrap();
        thread
            .append(ThreadEvent::Plan {
                plan_revision: Some(2),
                entries: vec!["Unfinished work".into()],
                statuses: vec!["pending".into()],
            })
            .unwrap();
        let controls = threads
            .adopt(ThreadSession::open(deps.clone(), &id).unwrap())
            .await;
        assert_eq!(open_view(&threads, id.clone()).await.unwrap().plan.len(), 1);
        controls.scheduled.store(true, Ordering::SeqCst);
        let held = controls.session.lock().await;
        controls.hub.open_new_run().unwrap();
        let busy = open_view(&threads, id.clone()).await.unwrap();
        assert!(busy.turn_running);
        assert!(
            busy.plan.is_empty(),
            "busy view retained the ended task list"
        );
        assert_eq!(busy.run.phase, RunPhase::Open);
        assert_eq!(busy.run.plan_revision, controls.hub.plan_revision());
        assert_eq!(thread.run_state().unwrap().unwrap().plan_revision, 2);
        drop(held);
        let unlocked = open_view(&threads, id).await.unwrap();
        assert_eq!(busy.plan, unlocked.plan);
        assert_eq!(busy.run, unlocked.run);
    }

    #[tokio::test]
    async fn saved_plan_ahead_invalidates_sidebar_cache_and_notification() {
        use harness_contracts::{RunState, ThreadEvent};
        let (_home, deps, threads) = test_threads().await;
        let mut thread = deps.store().create("plan", "fake", None).unwrap();
        let id = thread.meta().id.clone();
        let mut state = RunState {
            plan_revision: 2,
            ..Default::default()
        };
        thread.save_run_state(&state).unwrap();
        thread
            .append(ThreadEvent::Plan {
                plan_revision: Some(2),
                entries: vec!["Build".into()],
                statuses: vec![],
            })
            .unwrap();
        thread
            .append(ThreadEvent::Card {
                id: "plan".into(),
                plan_revision: Some(2),
                question: "Build?".into(),
                options: vec!["Run it".into()],
                recommended: None,
                steps: vec!["Build".into()],
            })
            .unwrap();
        let entries = thread.replay().unwrap();
        let before = thread_rows(&threads).unwrap().pop().unwrap();
        assert_eq!(before.questions, 1);
        assert!(Notice::of(&before, &entries, 2).card.is_some());
        state.plan_revision = 3;
        thread.save_run_state(&state).unwrap();
        let view = session::stored_view(&deps, &id).unwrap();
        assert!(!view.items.iter().any(|item| matches!(
            item,
            harness_contracts::ThreadItem::Card { answer: None, .. }
        )));
        let after = thread_rows(&threads).unwrap().pop().unwrap();
        assert_eq!(after.questions, 0);
        assert!(after.decisions.is_none());
        assert!(Notice::of(&after, &entries, 2).card.is_none());
    }

    #[tokio::test]
    async fn a_thread_waiting_for_lucas_keeps_its_checkout_from_a_new_thread() {
        use harness_contracts::ThreadEvent;
        let (home, deps, threads) = test_threads().await;
        let project = home.path().join("project");
        std::fs::create_dir(&project).unwrap();
        let git = |args: &[&str]| {
            let status = std::process::Command::new("git")
                .args(args)
                .current_dir(&project)
                .status()
                .unwrap();
            assert!(status.success());
        };
        git(&["init", "-q"]);
        std::fs::write(project.join("README.md"), "readme").unwrap();
        git(&["add", "."]);
        git(&[
            "-c",
            "user.name=Harness",
            "-c",
            "user.email=harness@example.invalid",
            "commit",
            "-q",
            "-m",
            "start",
        ]);
        let folder = project.display().to_string();
        let mut waiting = deps
            .store()
            .create("waiting", "fake", Some(&folder))
            .unwrap();
        assert_eq!(
            threads.admit(None, Some(project.clone())).unwrap(),
            Some(project.clone())
        );
        waiting
            .append(ThreadEvent::Card {
                id: "q".into(),
                plan_revision: None,
                question: "Which layout?".into(),
                options: vec!["A".into(), "B".into()],
                recommended: None,
                steps: vec![],
            })
            .unwrap();
        let copy = threads.admit(None, Some(project.clone())).unwrap().unwrap();
        assert_ne!(copy, project);
        assert!(copy.join("README.md").is_file());
        let id = waiting.meta().id.clone();
        assert_eq!(
            threads.admit(Some(&id), Some(project.clone())).unwrap(),
            Some(project.clone())
        );
    }

    #[tokio::test]
    async fn parallel_sessions_share_a_limit_but_not_controls_or_locks() {
        let (_home, deps, threads) = test_threads().await;
        let open = |title| {
            let thread = deps.store().create(title, "fake", None).unwrap();
            ThreadSession::open(deps.clone(), &thread.meta().id).unwrap()
        };
        let first = threads.adopt(open("one")).await;
        first.scheduled.store(true, Ordering::SeqCst);
        let _held = first.session.lock().await;
        threads.admit(None, None).unwrap();
        let second = threads.adopt(open("two")).await;
        second.scheduled.store(true, Ordering::SeqCst);
        assert!(second.session.try_lock().is_ok());
        assert!(threads.running(&first.id) && threads.running(&second.id));
        assert!(
            threads
                .admit(None, None)
                .unwrap_err()
                .contains("threads.maxParallel")
        );
        threads.admit_existing(&first.id).unwrap();
        first.hub.hold(true);
        assert!(threads.check_hold(&first.id).is_err());
        threads.check_hold(&second.id).unwrap();
        first.scheduled.store(false, Ordering::SeqCst);
        threads.admit(None, None).unwrap();
        assert!(threads.running(&second.id));
    }

    #[test]
    fn first_resume_prompt_carries_worker_reply_messages_and_attachments_in_order() {
        let queues = Queues::default();
        let file = MediaFile {
            path: "form.png".into(),
            kind: MediaKind::Image,
            bytes: 42,
        };
        queues.push("form", message("Worker answer: leave the database alone."));
        queues.push(
            "form",
            Queued {
                text: "Use this layout.".into(),
                attachments: vec![file.clone()],
            },
        );
        let first = queues.resume("form", "Keep my header.");
        assert!(first.text.ends_with(
            "Worker answer: leave the database alone.\n\nUse this layout.\n\nKeep my header."
        ));
        assert_eq!(first.attachments, [file]);
        assert!(queues.take("form").is_empty());
    }

    #[test]
    fn switching_threads_preserves_paused_messages_without_crossing_projects() {
        let queues = Queues::default();
        queues.push("work", message("Do not publish the report."));
        queues.push("home", message("Check the theme."));
        assert_eq!(queues.texts("work"), ["Do not publish the report."]);
        let home = queues.resume("home", "");
        assert!(home.text.ends_with("Check the theme."));
        assert!(!home.text.contains("report"));
        let work = queues.resume("work", "");
        assert!(work.text.ends_with("Do not publish the report."));
        assert!(!queues.resume("work", "").text.contains("Do not publish"));
    }
}
