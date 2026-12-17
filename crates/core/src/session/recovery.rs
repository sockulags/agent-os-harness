use super::*;

pub(super) struct Lease(std::fs::File);

impl Drop for Lease {
    fn drop(&mut self) {
        // A forked child can keep the file description alive until exec.
        let _ = self.0.unlock();
    }
}

impl ThreadSession {
    pub fn deadline_pause(&self) -> impl Fn() -> Result<(), SessionError> + use<> {
        let hub = self.hub.clone();
        let thread = self.thread.clone();
        let checks = self.checks.clone();
        let workers = self.workers.clone();
        move || {
            hub.hold_with_reserve(workers.quota_reserve());
            checks.cancel();
            let state = hub.state();
            lock(&thread).save_run_state(&state)?;
            Ok(())
        }
    }

    /// Spec 70: the thread goes on with another provider as its main agent. It starts a new
    /// session with the work skill and the latest messages.
    pub fn switch_main_agent(
        deps: SessionDeps,
        id: &str,
        provider: &str,
        model: Option<String>,
    ) -> Result<Self, SessionError> {
        let definition = deps.provider(provider)?;
        let choice = main_agent_choices(deps.probe.as_ref(), std::slice::from_ref(&definition))
            .pop()
            .expect("one provider gives one choice");
        if let Some(reason) = choice.reason {
            return Err(SessionError::NotPickable {
                provider: provider.to_owned(),
                reason,
            });
        }
        let lease = Self::lease(&deps, id)?;
        let store = deps.store();
        let meta = store.meta(id)?;
        explore::check_mode(&deps, &definition, meta.mode)?;
        if let Some(project) = &meta.project {
            let scoped = crate::settings::for_project(&deps.settings, Path::new(project))
                .map_err(SessionError::Settings)?;
            crate::settings::check_provider(&scoped, provider).map_err(SessionError::Settings)?;
        }
        let from = meta.provider;
        if from == provider {
            // Spec 73: the same provider keeps its session; only the model changes.
            if model.is_some() {
                store.update_meta(id, |meta| meta.model = model)?;
            }
            return Self::open_leased(deps, id, lease);
        }
        store.update_meta(id, |meta| {
            meta.provider = provider.to_owned();
            meta.session_id = None;
            meta.model = model;
            meta.thought_level = None;
        })?;
        let intro = format!("You take over this thread as its main agent from {from}.");
        Self::fresh(
            lease,
            deps,
            id,
            &from,
            ThreadEvent::MainAgentChanged {
                from: from.clone(),
                to: provider.to_owned(),
            },
            &intro,
        )
    }

    /// Spec 71: the main agent goes on in a fresh session of the same provider, so its context
    /// starts small. It reads the latest messages and the task list first.
    pub fn compact(deps: SessionDeps, id: &str) -> Result<Self, SessionError> {
        let lease = Self::lease(&deps, id)?;
        let store = deps.store();
        let provider = store.meta(id)?.provider;
        store.update_meta(id, |meta| meta.session_id = None)?;
        Self::fresh(
            lease,
            deps,
            id,
            &provider,
            ThreadEvent::Compacted {
                provider: provider.clone(),
                auto: false,
            },
            "You continue this thread in a fresh session: Lucas compacted it because the earlier session's context was getting full.",
        )
    }

    fn fresh(
        lease: Lease,
        deps: SessionDeps,
        id: &str,
        from: &str,
        event: ThreadEvent,
        intro: &str,
    ) -> Result<Self, SessionError> {
        let mut session = Self::open_leased(deps, id, lease)?;
        session.record(event)?;
        session.first_prompt = Some(FirstPrompt::Handover {
            from: from.to_owned(),
            intro: intro.to_owned(),
        });
        Ok(session)
    }

    pub fn own_thread(&mut self) -> Result<(), SessionError> {
        if self.owner.is_some() {
            self.cards.expire_permissions();
            return Ok(());
        }
        let id = self.id();
        let lease = Self::lease(&self.deps, &id)?;
        let stored = self.deps.store().meta(&id)?;
        let thread = lock(&self.thread);
        if stored.mode != thread.meta().mode || stored.provider != thread.meta().provider {
            return Err(SessionError::Gate(
                "Thread mode or provider changed. Reopen this thread.".into(),
            ));
        }
        drop(thread);
        self.owner = Some(lease);
        self.cards.expire_permissions();
        Ok(())
    }

    pub fn open_owned(deps: SessionDeps, id: &str) -> Result<Self, SessionError> {
        // Acquire before replay can mark another instance's workers as orphaned.
        let lease = Self::lease(&deps, id)?;
        Self::open_leased(deps, id, lease)
    }

    fn open_leased(deps: SessionDeps, id: &str, lease: Lease) -> Result<Self, SessionError> {
        let mut session = Self::open(deps, id)?;
        session.owner = Some(lease);
        session.cards.expire_permissions();
        Ok(session)
    }

    pub(super) fn lease(deps: &SessionDeps, id: &str) -> Result<Lease, SessionError> {
        if id.is_empty()
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        {
            return Err(SessionError::Gate("Invalid thread id".into()));
        }
        let folder = deps.home.join("session-locks");
        std::fs::create_dir_all(&folder)?;
        let file = std::fs::File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(folder.join(id))?;
        file.try_lock().map_err(|error| {
            SessionError::Gate(format!(
                "Another Harness session may still own this thread. No prompt sent. {error}"
            ))
        })?;
        Ok(Lease(file))
    }

    fn recover_for_prompt(&mut self) -> Result<(), SessionError> {
        let mut entries = lock(&self.thread).replay()?;
        // The current message is already in the ledger and will be sent in full below.
        if matches!(
            entries.last().map(|e| &e.event),
            Some(ThreadEvent::UserMessage { .. })
        ) {
            entries.pop();
        }
        let context = self.handover_context(&entries, &self.provider.id,
            "The previous provider session was busy. Continue from the recorded thread. Check the current files, workers and evidence first. Do not repeat external actions or assume earlier requests are still pending.");
        lock(&self.thread).forget_session()?;
        self.recovery = Some(context);
        self.context_sent = None;
        self.record(ThreadEvent::Compacted {
            provider: self.provider.id.clone(),
            auto: true,
        })?;
        Ok(())
    }

    /// Starts the agent if it is not running: a new session the first time, `session/load`
    /// after that.
    pub(super) async fn agent(
        &mut self,
    ) -> Result<(Arc<AgentConnection>, acp::SessionId), SessionError> {
        if let Some(live) = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
        {
            return Ok(live);
        }
        // Old threads remain readable even when the binary has changed. Check the
        // current launch before sending their history to a new process.
        if harness_acp::is_antigravity(&self.provider)
            && let Some(reason) = main_agent_choices(
                self.deps.probe.as_ref(),
                std::slice::from_ref(&self.provider),
            )
            .pop()
            .and_then(|choice| choice.reason)
        {
            return Err(SessionError::NotPickable {
                provider: self.provider.id.clone(),
                reason,
            });
        }
        let (sender, mut events) = mpsc::unbounded_channel();
        let agent = Arc::new(AgentConnection::spawn_for(
            &self.provider,
            self.connection_gate(),
            sender,
            Some(&self.cwd),
        )?);
        let initialized = agent.initialize().await?;
        crate::antigravity::compatible(&self.provider, &initialized).map_err(SessionError::Gate)?;
        self.images = initialized.agent_capabilities.prompt_capabilities.image;
        self.steers.store(
            (harness_acp::steers(&initialized) || agent.native_steering())
                && crate::antigravity::steering_verified(&self.provider, self.deps.probe.as_ref()),
            Ordering::SeqCst,
        );
        let known = lock(&self.thread).meta().session_id.clone();
        let (session, modes, options) = match known {
            Some(id) => {
                let session = acp::SessionId::new(id);
                let loaded = match agent
                    .load_session(&session, &self.cwd, self.mcp_servers()?)
                    .await
                {
                    Ok(response) => response,
                    Err(error) if error.session_busy() && !self.hub.on_hold() => {
                        // Only session/load failed. No prompt or side effect may be retried.
                        agent.stop().await;
                        self.recover_for_prompt()?;
                        return Box::pin(self.agent()).await;
                    }
                    Err(error) => {
                        agent.stop().await;
                        return Err(error.into());
                    }
                };
                // The agent replays the conversation; the ledger has it already.
                while events.try_recv().is_ok() {}
                (session, loaded.modes, loaded.config_options)
            }
            None => {
                let created = agent.new_session(&self.cwd, self.mcp_servers()?).await?;
                lock(&self.thread).set_session(&created.session_id.0)?;
                self.record(ThreadEvent::SessionStarted {
                    session_id: created.session_id.0.to_string(),
                    mode: self.mode.clone(),
                })?;
                (created.session_id, created.modes, created.config_options)
            }
        };
        crate::antigravity::mode(
            &self.provider,
            modes.as_ref(),
            self.mode.as_deref(),
            self.exploring(),
        )
        .map_err(SessionError::Gate)?;
        if self.exploring()
            && !modes.as_ref().is_some_and(|m| {
                m.available_modes
                    .iter()
                    .any(|mode| self.matches_mode(&mode.id.0))
            })
        {
            agent.stop().await;
            return Err(SessionError::Gate(
                "Provider does not offer read-only mode. No prompt sent.".into(),
            ));
        }
        let current = modes.map(|modes| modes.current_mode_id);
        let (model, thought_level) = {
            let thread = lock(&self.thread);
            let meta = thread.meta();
            // Spec 63: with no level of its own the main agent runs on the provider's reasoning.
            let level = meta
                .thought_level
                .clone()
                .or_else(|| reasoning_for(&self.deps.settings, &self.provider.id));
            (meta.model.clone(), level)
        };
        let mut options = options.unwrap_or_default();
        if let Some(wanted) = model {
            match crate::workers::confirm_model(&agent, &session, &options, &wanted).await {
                Ok(Some(updated)) => options = updated,
                Ok(None) => {}
                Err(reason) => {
                    agent.stop().await;
                    return Err(SessionError::NotPickable {
                        provider: self.provider.id.clone(),
                        reason,
                    });
                }
            }
        }
        if thought_level.is_some() {
            crate::workers::choose_option(
                &agent,
                &session,
                &options,
                acp::SessionConfigOptionCategory::ThoughtLevel,
                thought_level.as_deref(),
            )
            .await;
        }
        if let Some(mode) = &self.mode
            && (self.exploring()
                || harness_acp::is_antigravity(&self.provider)
                || current.as_ref().map(|id| id.0.as_ref()) != Some(mode.as_str()))
            && let Err(error) = agent.set_mode(&session, mode).await
        {
            agent.stop().await;
            return Err(error.into());
        }
        *self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) =
            Some((Arc::clone(&agent), session.clone()));
        self.events = Some(events);
        Ok((agent, session))
    }
}

impl ThreadSession {
    pub fn archive_after_reply(&self) -> Result<bool, SessionError> {
        let state = self.hub.state();
        if self.running.load(Ordering::SeqCst)
            || state.phase != RunPhase::Ended
            || state.interrupted == Some(true)
            || !state
                .decisions
                .as_ref()
                .and_then(|d| d.last())
                .is_some_and(|d| d.archive)
        {
            return Ok(false);
        }
        self.deps
            .store()
            .update_meta(&self.id(), |meta| meta.archived = true)?;
        Ok(true)
    }
}

impl ThreadSession {
    pub fn restore_pause(&self, previous: RunState) -> Result<(), SessionError> {
        self.hub
            .hold_with_reserve(previous.quota_reserve.unwrap_or_default());
        self.hub.hold_tasks(previous.held_tasks.unwrap_or_default());
        lock(&self.thread).save_run_state(&self.hub.state())?;
        Ok(())
    }

    pub fn select_resume(&self, excluded: Vec<harness_contracts::TaskLink>) -> Result<(), String> {
        if !self.hub.on_hold() {
            return Err("Thread is no longer paused.".into());
        }
        if !excluded.is_empty() {
            let entries = self
                .deps
                .store()
                .entries(&self.id())
                .map_err(|e| e.to_string())?;
            let nodes = crate::graph::project(&entries, self.hub.plan_revision())
                .filter(|g| !g.is_empty())
                .unwrap_or_else(|| {
                    crate::run_gate::PlanReplay::read(&entries, self.hub.plan_revision())
                        .steps()
                        .enumerate()
                        .map(|(i, (text, status))| harness_contracts::GraphNode {
                            task: harness_contracts::TaskLink {
                                id: format!("step:{}", i + 1),
                                text: text.into(),
                                status: None,
                                depends_on: vec![],
                            },
                            status: status.into(),
                            owner: None,
                            waiting: vec![],
                            retry: false,
                        })
                        .collect()
                });
            crate::graph::validate_resume(&nodes, &excluded)?;
        }
        self.hub.hold_tasks(excluded);
        Ok(())
    }

    pub fn save_hold(&self, paused: bool) -> Result<(), SessionError> {
        if paused {
            self.hub.hold_with_reserve(self.workers.quota_reserve());
        } else {
            self.hub.hold(false);
        }
        let state = self.hub.state();
        if let Err(error) = lock(&self.thread).save_run_state(&state) {
            self.hub.hold(true);
            return Err(error.into());
        }
        Ok(())
    }
}
pub(super) fn guard_quota(
    workers: &Workers,
    hub: RunHub,
    thread: Arc<Mutex<Thread>>,
    checks: Checks,
) {
    workers.on_quota_hold(move |percent| {
        hub.hold_with_reserve(percent);
        checks.cancel();
        if let Err(error) = lock(&thread).save_run_state(&hub.state()) {
            eprintln!("Could not save quota pause: {error}");
        }
    });
}

#[cfg(all(test, unix))]
#[test]
fn closing_the_session_unlocks_even_with_an_inherited_descriptor() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("thread");
    let lease = Lease(std::fs::File::create(&path).unwrap());
    lease.0.try_lock().unwrap();
    let inherited = lease.0.try_clone().unwrap();
    let next = std::fs::File::open(path).unwrap();
    assert!(matches!(
        next.try_lock(),
        Err(std::fs::TryLockError::WouldBlock)
    ));
    drop(lease);
    next.try_lock().unwrap();
    drop(inherited);
}
