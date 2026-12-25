//! Opening a stored thread and putting a session together.
use super::*;

/// Workers whose session ended with Harness never finished in the ledger: they are stopped now,
/// so the thread view does not show them running. Returns the count of workers so far, so new
/// ids do not repeat old ones.
fn close_orphan_workers(thread: &mut Thread, entries: &[LedgerEntry]) -> Result<u64, SessionError> {
    let view = crate::view::thread_view(thread.meta().clone(), entries, RunState::default(), false);
    for row in &view.workers {
        if !row.state.finished() {
            thread.append(ThreadEvent::WorkerFinished {
                worker: row.id.clone(),
                state: WorkerState::Stopped,
                report: ORPHAN_REPORT.into(),
                files: Vec::new(),
            })?;
        }
    }
    for helper in view.subagents.into_iter().filter(|h| h.status.active()) {
        thread.append(helpers::orphaned(helper.id))?;
    }
    Ok(view.workers.len() as u64)
}

impl ThreadSession {
    /// Opens an earlier thread, after Harness restarted. The agent starts on the next message,
    /// with `session/load`, and the run continues where it was.
    pub fn open(mut deps: SessionDeps, id: &str) -> Result<Self, SessionError> {
        let mut thread = deps.store().open(id)?;
        unsaved::Unsaved::of(&deps.home, id).recover(&mut thread)?;
        let meta = thread.meta().clone();
        if let Some(project) = &meta.project {
            deps.settings = crate::settings::for_project(&deps.settings, Path::new(project))
                .map_err(SessionError::Settings)?;
        }
        let work_skill = deps.work_skill()?;
        let definition = deps.provider(&meta.provider)?;

        let cwd = meta
            .project
            .map_or_else(|| deps.home.join("scratch").join(&meta.id), PathBuf::from);
        let config = RunConfig {
            project: cwd.clone(),
            work_skill: work_skill.clone(),
            settings: deps.settings.gate.clone(),
            trust: meta.trust,
            home: deps.home.clone(),
        };
        let entries = thread.replay()?;
        let saved = thread.run_state()?.map(|state| deps.for_chat(state));
        let mut gate = match saved {
            Some(state) => RunGate::resume(config, state),
            None => RunGate::open(config),
        }
        .map_err(SessionError::Gate)?;
        let current_plan = gate.restore_plan(&entries);
        let first_worker = close_orphan_workers(&mut thread, &entries)?;
        let mut session = Self::assemble(deps, thread, gate, definition, cwd, work_skill)?;
        if meta.session_id.is_none() && !entries.is_empty() {
            session.mode_handover();
        }
        session.cards.restore(&entries, current_plan);
        session.workers.skip_ids(first_worker);
        session.workers.restore_routes(&entries);
        Ok(session)
    }

    pub(super) fn assemble(
        deps: SessionDeps,
        thread: Thread,
        gate: RunGate,
        provider: ProviderDefinition,
        cwd: PathBuf,
        work_skill: PathBuf,
    ) -> Result<Self, SessionError> {
        let id = thread.meta().id.clone();
        let first_prompt = thread
            .meta()
            .session_id
            .is_none()
            .then_some(FirstPrompt::Start);
        let mode = main_agent_choices(deps.probe.as_ref(), std::slice::from_ref(&provider))
            .pop()
            .and_then(|c| c.mode);
        let skills = crate::skills::tools::SkillTools::new(&deps.home, &cwd, &provider.id, true);
        let thread = Arc::new(Mutex::new(thread));
        let ledger = Arc::clone(&thread);
        let notify = deps.notify.clone();
        let record: Recorder = Arc::new(move |event| {
            // A ledger that cannot be written is reported on the next turn's own append.
            let _ = lock(&ledger).append(event);
            if let Some(notify) = &notify {
                notify(&id);
            }
        });
        let cards = Arc::new(Cards {
            record: Arc::clone(&record),
            pending: Mutex::default(),
            next: AtomicU64::new(1),
            approve_plan: std::sync::OnceLock::new(),
        });
        let hub = RunHub::new(gate, record, Arc::new(Arc::clone(&cards)));
        let _ = cards.approve_plan.set(hub.plan_approver());
        let worker_ledger = Arc::clone(&thread);
        let (worker_notify, worker_id) = (deps.notify.clone(), lock(&thread).meta().id.clone());
        let graph_store = deps.store();
        let graph_id = worker_id.clone();
        let (graph_hub, plan_hub) = (hub.clone(), hub.clone());
        let tokens = crate::tokens::TokenLedger::new(&deps.home, &worker_id);
        let worker_context = WorkerContext {
            tokens: tokens.clone(),
            worker_plan: Arc::new(move |role| {
                if plan_hub.on_hold() {
                    return Err("Thread paused.");
                }
                plan_hub.plan_approval().for_role(role.name())
            }),
            check_group: Arc::new(move |group| {
                graph_hub.check_held(group)?;
                let entries = graph_store.entries(&graph_id).map_err(|e| e.to_string())?;
                crate::graph::check_group(&entries, group, graph_hub.plan_revision())
            }),
            global_settings: deps.home.join("settings.json"),
            providers: deps.providers.clone(),
            probe: deps.probe.clone(),
            settings: deps.settings.clone(),
            main_provider: provider.id.clone(),
            main_level: Arc::new(Mutex::new(lock(&thread).meta().thought_level.clone())),
            project: cwd.clone(),
            work_skill,
            worktrees: deps.home.join("worktrees").join(&worker_id),
            mcp: Arc::clone(&deps.mcp),
            record: Arc::new(move |worker, event| {
                let _ = lock(&worker_ledger).append_from(worker, event);
                if let Some(notify) = &worker_notify {
                    notify(&worker_id);
                }
            }),
            asker: Some(Arc::new(Arc::clone(&cards))),
        };
        let workers = Workers::with_hub(worker_context, Some(hub.clone()));
        let checks = Checks::new(
            deps.settings.checks.clone(),
            cwd.clone(),
            Duration::from_secs(deps.settings.workers.wait_seconds),
        );
        let meta = lock(&thread).meta().clone();
        recovery::guard_quota(&workers, hub.clone(), thread.clone(), checks.clone());
        let settings_access = SettingsAccess {
            home: deps.home.clone(),
            project: meta.project.map(PathBuf::from),
            thread: meta.id,
        };
        let mcp_session = deps.mcp.register(Arc::new(ThreadTools {
            skills: skills.clone(),
            hub: hub.clone(),
            workers: workers.clone(),
            checks: checks.clone(),
            project: cwd.clone(),
            settings: settings_access.clone(),
        }))?;
        let settings_stamp = SettingsFiles::new(&deps.home).stamp();
        let (steer_sender, steering) = mpsc::unbounded_channel();
        Ok(Self {
            deps,
            thread,
            hub,
            workers,
            checks,
            cards,
            provider,
            mode,
            skills,
            cwd,
            mcp_session,
            live: Live::default(),
            events: None,
            helpers: Helpers::default(),
            background: None,
            inbox: None,
            receipt: None,
            last_turn: Instant::now(),
            stream: stream::Stream::default(),
            tokens,
            first_prompt,
            owner: None,
            recovery: None,
            running: Arc::default(),
            settings_access,
            settings_stamp,
            preferences_sent: None,
            memory_sent: None,
            project_sent: None,
            choice: ChoiceSlot::default(),
            images: false,
            model_change: None,
            steering: Some(steering),
            steer_sender: Arc::new(Mutex::new(steer_sender)),
            steers: Arc::default(),
        })
    }
}
