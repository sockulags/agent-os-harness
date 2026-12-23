//! One worker's session, from its agent process to its report.
use super::*;

impl Workers {
    pub(super) async fn run(
        &self,
        id: &str,
        current: crate::settings::WorkerSettings,
        pick: Selection,
        cwd: &Path,
        prompt: &str,
        evidence: Option<PathBuf>,
    ) -> Result<String, String> {
        let context = &self.0.context;
        let crate::settings::WorkerSettings {
            settings,
            project_model,
        } = current;
        let (role, plan_revision, group) = {
            let table = self.table();
            let entry = table
                .get(id)
                .ok_or_else(|| format!("no worker `{id}` in this run"))?;
            (
                entry.task.role,
                entry.task.plan_revision,
                entry.task.group.clone(),
            )
        };
        let (assignment, reason, definition, choice) =
            self.resolve(&settings, role, pick.clone())?;
        let restricted = restricted_models(&settings, &assignment.provider);
        let confirm = project_model
            || pick.explicit_model()
            || matches!(
                &pick,
                Selection::Retry { previous_provider, previous_model: Some(_), .. }
                    if previous_provider == &assignment.provider
            );
        if let Some(group) = &group {
            group.check(id, context)?;
        }
        {
            let mut table = self.table();
            self.check_separation(&settings, role, &assignment.provider, &table)?;
            let entry = table
                .get_mut(id)
                .ok_or_else(|| format!("no worker {id} in this run"))?;
            entry.status.provider.clone_from(&assignment.provider);
            entry.status.model.clone_from(&assignment.model);
            entry.status.routing_reason = Some(reason);
        }
        let record = Arc::clone(&context.record);
        let worker = id.to_owned();
        let activity = Arc::new(AtomicBool::new(false));
        let observed = activity.clone();
        let tagged: Tagged = Arc::new(move |event| {
            if !matches!(event, ThreadEvent::WorkerStarted { .. }) {
                observed.store(true, Ordering::SeqCst);
            }
            record(Some(&worker), event);
        });
        let aside = matches!(pick, Selection::Aside);
        let mut gate = WorkerGate::new(
            assignment.role,
            evidence,
            cwd,
            &settings,
            Arc::clone(&tagged),
        )?;
        gate.aside = aside;
        let tools = context
            .mcp
            .register(Arc::new(WorkerTools {
                skills: crate::skills::tools::SkillTools::new(
                    context.global_settings.parent().unwrap_or(Path::new(".")),
                    &context.project,
                    &assignment.provider,
                    false,
                ),
                work_skill: context.work_skill.clone(),
                record: Arc::clone(&tagged),
                asker: context
                    .asker
                    .clone()
                    .filter(|_| !aside && settings.gate.worker_questions),
                label: format!("The {} ({id})", assignment.role.name()),
            }))
            .map_err(|error| format!("could not open the worker's MCP access: {error}"))?;
        let (stop_signal, message_signal) = self
            .table()
            .get(id)
            .map(|entry| {
                (
                    Arc::clone(&entry.stop_signal),
                    Arc::clone(&entry.message_signal),
                )
            })
            .unwrap_or_default();
        let task = async {
            let (sender, mut events) = mpsc::unbounded_channel();
            if (context.worker_plan)(role)? != plan_revision {
                return Err(REPLACED_PLAN.into());
            }
            let agent = Arc::new(
                AgentConnection::spawn_for(&definition, Arc::new(gate), sender, Some(cwd))
                    .map_err(|error| error.to_string())?,
            );
            if let Some(entry) = self.table().get_mut(id) {
                entry.process = Some(Arc::clone(&agent));
            }
            self.set_state(id, WorkerState::Running);
            let initialized = agent
                .initialize()
                .await
                .map_err(|error| error.to_string())?;
            crate::antigravity::compatible(&definition, &initialized)?;
            let mut tokens = context.tokens.clone();
            tokens.started(&initialized);
            let servers = context.servers(&tools, &settings, assignment.role, aside)?;
            let created = agent
                .new_session(cwd, servers)
                .await
                .map_err(|error| error.to_string())?;
            crate::antigravity::mode(
                &definition,
                created.modes.as_ref(),
                choice.mode.as_deref(),
                false,
            )?;
            let session = created.session_id.clone();
            if let Some(mode) = &choice.mode {
                let current = created
                    .modes
                    .as_ref()
                    .map(|modes| modes.current_mode_id.0.to_string());
                if harness_acp::is_antigravity(&definition)
                    || current.as_deref() != Some(mode.as_str())
                {
                    agent
                        .set_mode(&session, mode)
                        .await
                        .map_err(|error| error.to_string())?;
                }
            }
            let options = created.config_options.as_deref().unwrap_or_default();
            let mut wanted = assignment.model.as_deref();
            if restricted && wanted.is_none() {
                let (offered, current) =
                    select_options(options, acp::SessionConfigOptionCategory::Model);
                let eligible = choice
                    .models
                    .iter()
                    .find(|m| Some(&m.id) == current.as_ref())
                    .or_else(|| {
                        choice
                            .models
                            .iter()
                            .find(|m| offered.iter().any(|live| live.id == m.id))
                    })
                    .ok_or("No configured model is available in this session. No prompt sent.")?;
                wanted = Some(&eligible.id);
            }
            let (model, model_set, after) = if (confirm || restricted)
                && let Some(wanted) = wanted
            {
                let updated = confirm_model(&agent, &session, options, wanted).await?;
                (Some(wanted.to_owned()), true, updated)
            } else {
                choose_option(
                    &agent,
                    &session,
                    options,
                    acp::SessionConfigOptionCategory::Model,
                    assignment.model.as_deref(),
                )
                .await
            };
            let model_options = after.clone().unwrap_or_else(|| options.to_vec());
            tokens.runs_on(&model_options);
            // A new model can offer other levels, so the level is set from the options after it.
            if assignment.thought_level.is_some() {
                let options = after
                    .or_else(|| created.config_options.clone())
                    .unwrap_or_default();
                choose_option(
                    &agent,
                    &session,
                    &options,
                    acp::SessionConfigOptionCategory::ThoughtLevel,
                    assignment.thought_level.as_deref(),
                )
                .await;
            }
            let current =
                crate::settings::worker_settings(&context.global_settings, &context.project, role)?;
            crate::settings::check_provider(&current.settings, &assignment.provider)?;
            let (latest, _, launch, allowed) =
                self.resolve(&current.settings, role, pick.clone())?;
            if latest.provider != assignment.provider || launch != definition {
                return Err("The worker provider changed during startup. No prompt sent.".into());
            }
            let limited = restricted_models(&current.settings, &latest.provider);
            if (limited && !allowed.models.iter().any(|m| Some(&m.id) == model.as_ref()))
                || ((current.project_model || limited)
                    && latest.model.is_some()
                    && latest.model != model)
            {
                return Err(
                    "The session model no longer matches project settings. No prompt sent.".into(),
                );
            }
            if let Some(group) = &group {
                group.check(id, context)?;
            }
            if (context.worker_plan)(role)? != plan_revision {
                return Err(REPLACED_PLAN.into());
            }
            if let Some(entry) = self.table().get_mut(id) {
                entry.live = Some((Arc::clone(&agent), session.clone()));
                entry.status.ran_on = model.clone();
                entry.status.model_set = model_set;
            }
            tagged(ThreadEvent::WorkerStarted {
                worker: id.to_owned(),
                role: assignment.role,
                provider: assignment.provider.clone(),
                model: model.clone(),
                model_set,
            });
            let (_, live_model) =
                select_options(&model_options, acp::SessionConfigOptionCategory::Model);
            let mut reserve_allowed = !confirm
                && model.is_some()
                && live_model == model
                && (assignment.model.is_none() || model_set);
            let mut transcript = Transcript::new(Arc::clone(&tagged));
            self.0.changed.notify_waiters();
            let mut text = prompt.to_owned();
            let response = loop {
                let response = {
                    if self.quota_reserve() > 0 {
                        if let Err(reason) = self.check_quota(&definition).await {
                            if !aside {
                                self.hold_for_quota();
                            }
                            return Err(reason);
                        }
                        self.recheck_route(id, &assignment, &pick, model.as_deref())?;
                    }
                    if (context.worker_plan)(role)? != plan_revision {
                        return Err(REPLACED_PLAN.into());
                    }
                    if self
                        .table()
                        .get(id)
                        .is_none_or(|entry| entry.stop_asked.load(Ordering::Acquire))
                    {
                        return Err("Worker stopped before dispatch.".into());
                    }
                    if self
                        .available(&current.settings, role, &assignment.provider)?
                        .0
                        != definition
                    {
                        return Err("The worker launch changed. No prompt sent.".into());
                    }
                    let accept_update = |update: &acp::SessionUpdate| -> Result<(), String> {
                        if harness_acp::is_antigravity(&definition)
                            && let acp::SessionUpdate::CurrentModeUpdate(mode) = update
                            && mode.current_mode_id.0.as_ref() != "default"
                        {
                            return Err("Gemini worker left the verified permission mode.".into());
                        }
                        Ok(())
                    };
                    let prompt_call = agent.prompt(&session, &text);
                    tokio::pin!(prompt_call);
                    loop {
                        tokio::select! {
                            biased;
                            Some(event) = events.recv() => {
                                reserve_allowed=false;
                                accept_update(&event.notification.update)?; transcript.take(event.notification.update);
                            },
                            response = &mut prompt_call => {
                                while let Ok(event) = events.try_recv() {
                                    reserve_allowed=false;
                                    accept_update(&event.notification.update)?; transcript.take(event.notification.update);
                                }
                                break response;
                            }
                            // Spec 71: the user wrote to the worker: its turn stops and takes their words.
                            () = message_signal.notified() => {
                                let _ = agent.cancel(&session);
                            }
                        }
                    }
                };
                transcript.flush();
                if let Err(error) = &response
                    && reserve_allowed
                    && !activity.load(Ordering::SeqCst)
                    && reserve::quota_rejection(error)
                {
                    let backup = self.approved_reserve(&assignment, model.as_deref(), &pick)?;
                    let updated = confirm_model(&agent, &session, &model_options, &backup).await?;
                    tokens.runs_on(updated.as_deref().unwrap_or_default());
                    if let Some(level) = assignment.thought_level.as_deref() {
                        choose_option(
                            &agent,
                            &session,
                            updated.as_deref().unwrap_or_default(),
                            acp::SessionConfigOptionCategory::ThoughtLevel,
                            Some(level),
                        )
                        .await;
                    }
                    if self.approved_reserve(&assignment, model.as_deref(), &pick)? != backup
                        || (context.worker_plan)(role)? != plan_revision
                        || activity.load(Ordering::SeqCst)
                        || !events.is_empty()
                    {
                        return Err("Work or settings changed before switching models.".into());
                    }
                    if let Some(group) = &group {
                        group.check(id, context)?;
                    }
                    self.record_reserve(id, &assignment, &backup, &tagged)?;
                    reserve_allowed = false;
                    continue;
                }
                reserve_allowed = false;
                let response = response.map_err(|error| error.to_string())?;
                // Every answered prompt is a turn, also one the user's words cut short.
                tokens.turn_ended(&assignment.provider, role.name(), response.usage.as_ref());
                if let Some(usage) = &response.usage {
                    tagged(ThreadEvent::Usage {
                        input_tokens: usage.input_tokens,
                        output_tokens: usage.output_tokens,
                    });
                    if let Some(entry) = self.table().get_mut(id) {
                        entry.status.input_tokens += usage.input_tokens;
                        entry.status.output_tokens += usage.output_tokens;
                    }
                }
                let words = match self.table().get_mut(id) {
                    Some(entry) if !entry.stop_asked.load(Ordering::Acquire) => {
                        std::mem::take(&mut entry.messages)
                    }
                    _ => Vec::new(),
                };
                if words.is_empty() {
                    break response;
                }
                for words in &words {
                    tagged(ThreadEvent::UserMessage {
                        text: words.clone(),
                        attachments: Vec::new(),
                    });
                }
                text = format!(
                    "The user, who follows this thread, writes to you:\n\n{}\n\nTake it into account and go on with your task. Your report still goes to your parent.",
                    words.join("\n\n")
                );
            };
            let stop_reason = serde_json::to_value(response.stop_reason)
                .ok()
                .and_then(|value| value.as_str().map(str::to_owned))
                .unwrap_or_default();
            tagged(ThreadEvent::TurnEnded {
                stop_reason: stop_reason.clone(),
            });
            if response.stop_reason != acp::StopReason::EndTurn {
                return Err(format!("the worker's turn ended with {stop_reason}"));
            }
            Ok(transcript.last_message())
        };
        tokio::pin!(task);
        let result = tokio::select! {
            biased;
            () = stop_signal.notified() => {
                let live = self.table().get(id).and_then(|entry| entry.live.clone());
                if let Some((agent,session)) = live && agent.cancel(&session).is_ok() {
                    let grace = Duration::from_secs(settings.workers.wait_seconds);
                    let _ = tokio::time::timeout(grace, &mut task).await;
                }
                Err("Worker stopped.".into())
            }
            result = &mut task => result,
        };
        context.mcp.unregister(&tools);
        result
    }
}
