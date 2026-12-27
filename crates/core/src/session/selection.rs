use super::*;
use harness_contracts::LevelFallback;

pub(super) fn verified_mode(
    report: &harness_contracts::ProviderReport,
    provider: &ProviderDefinition,
) -> Option<String> {
    let mode = report.read_only_mode.as_ref()?;
    let passed = |id| {
        report
            .checks
            .iter()
            .any(|c| c.id == id && c.status == CheckStatus::Pass)
    };
    (matches!(mode.as_str(), "read-only" | "plan")
        && report.modes.contains(mode)
        && report.launch_id.as_ref() == Some(&crate::versions::launch_id(provider))
        && passed(CheckId::ReadOnly)
        && passed(CheckId::GateRefusedWrite))
    .then(|| mode.clone())
}

impl ThreadSession {
    /// A queued follow-up, resume or CI wake may bypass message_thread. Limit
    /// inherited modes again here. Only a project dispatch can promote one.
    pub(super) fn check_project_limit(&self) -> Result<(), SessionError> {
        let store = self.deps.store();
        let meta = store.meta(&self.id())?;
        let Some(member) = meta.member.filter(|m| !m.chat) else {
            return Ok(());
        };
        let project = crate::projects::get(&self.deps.home, &member.project)
            .map_err(SessionError::Settings)?;
        if project.inherited_trust.get(&meta.id) != Some(&meta.trust) {
            return Ok(());
        }
        let chat = store.meta(&project.chat)?;
        if project.archived
            || chat.archived
            || !chat
                .member
                .is_some_and(|m| m.chat && m.project == member.project)
        {
            return Err(SessionError::Settings(
                "The original project chat is unavailable.".into(),
            ));
        }
        if chat.trust < meta.trust {
            lock(&self.thread).set_choice(ThreadChoice {
                model: meta.model,
                thought_level: meta.thought_level,
                trust: chat.trust,
            })?;
            self.hub.set_trust(chat.trust);
            crate::projects::change(&self.deps.home, &member.project, |known| {
                if known.inherited_trust.get(&meta.id) == Some(&meta.trust) {
                    known.inherited_trust.insert(meta.id.clone(), chat.trust);
                }
                Ok(())
            })
            .map_err(SessionError::Settings)?;
        }
        Ok(())
    }

    pub async fn apply_choice(&mut self) -> Result<(), SessionError> {
        let Some(choice) = self.choice.take() else {
            return Ok(());
        };
        self.own_thread()?;
        let before = lock(&self.thread).meta().clone();
        if (before.model != choice.model || before.thought_level != choice.thought_level)
            && self.agent_running()
        {
            self.stop_agent().await
        }
        let trust = choice.trust;
        self.workers.set_main_level(choice.thought_level.clone());
        lock(&self.thread).set_choice(choice)?;
        self.hub.set_trust(trust);
        Ok(())
    }
    pub(super) fn mode_handover(&mut self) {
        self.first_prompt = Some(FirstPrompt::Handover {
            from: self.provider.id.clone(),
            intro: "Continue the discussion. Earlier messages are context. Act only on the current request.".into(),
        });
    }
}

/// What the session runs on when it did not take the wanted level. A session that lists no
/// options at all says nothing about it.
fn level_fallback(
    wanted: Option<&str>,
    options: &[acp::SessionConfigOption],
) -> Option<LevelFallback> {
    let wanted = wanted.filter(|_| !options.is_empty())?;
    let (levels, current) =
        crate::workers::select_options(options, acp::SessionConfigOptionCategory::ThoughtLevel);
    let running = current.map(|id| {
        let name = levels.iter().find(|level| level.id == id);
        (
            name.map_or_else(|| id.clone(), |level| level.name.clone()),
            id,
        )
    });
    match running {
        Some((name, id)) if id == wanted || name.eq_ignore_ascii_case(wanted) => None,
        running => Some(LevelFallback {
            runs_on: running.map(|(name, _)| name),
        }),
    }
}

impl ThreadSession {
    // A provider can publish a model name under "default" at probe time
    // and bind that same id to a different model when a session resumes.
    fn model_target(
        &self,
        wanted: &str,
        options: &[acp::SessionConfigOption],
    ) -> Result<String, String> {
        if wanted != "default" {
            return Ok(wanted.into());
        }
        let saved = lock(&self.thread).meta().confirmed_model_name.clone();
        let Some(picked) = saved.as_deref().or_else(|| {
            self.deps
                .probe
                .as_ref()
                .and_then(|matrix| {
                    matrix
                        .providers
                        .iter()
                        .find(|row| row.provider == self.provider.id)
                })
                .and_then(|row| row.models.iter().find(|m| m.id == wanted))
                .map(|m| m.name.as_str())
        }) else {
            return Ok(wanted.into());
        };
        let (live, _) =
            crate::workers::select_options(options, acp::SessionConfigOptionCategory::Model);
        if live.iter().any(|m| m.id == wanted && m.name == picked) {
            return Ok(wanted.into());
        }
        let mut matches = live.iter().filter(|m| m.name == picked);
        match (matches.next(), matches.next()) {
            (Some(found), None) => Ok(found.id.clone()),
            _ => Err(format!(
                "{picked} is no longer the provider default. Refresh the provider and select a model. No prompt sent."
            )),
        }
    }

    pub(super) async fn configure_model(
        &mut self,
        agent: &AgentConnection,
        session: &acp::SessionId,
        mut options: Vec<acp::SessionConfigOption>,
    ) -> Result<(), SessionError> {
        let meta = lock(&self.thread).meta().clone();
        let selection_error = |reason| SessionError::NotPickable {
            provider: self.provider.id.clone(),
            reason,
        };
        let target = meta
            .model
            .as_deref()
            .map(|id| self.model_target(id, &options))
            .transpose()
            .map_err(selection_error)?;
        if let Some(id) = &target
            && let Some(updated) = crate::workers::confirm_model(agent, session, &options, id)
                .await
                .map_err(selection_error)?
        {
            options = updated;
        }
        let level = meta
            .thought_level
            .clone()
            .or_else(|| reasoning_for(&self.deps.settings, &self.provider.id));
        if let Some(level) = &level {
            let (_, _, after) = crate::workers::choose_option(
                agent,
                session,
                &options,
                acp::SessionConfigOptionCategory::ThoughtLevel,
                Some(level),
            )
            .await;
            if let Some(after) = after {
                options = after;
            }
        }
        self.tokens.runs_on(&options);
        lock(&self.thread).set_level_fallback(level_fallback(level.as_deref(), &options))?;
        if let Some(ref id) = target {
            let (live, current) =
                crate::workers::select_options(&options, acp::SessionConfigOptionCategory::Model);
            if current.as_ref() != Some(id)
                || self.model_target(id, &options).map_err(selection_error)? != *id
            {
                return Err(selection_error(format!(
                    "Selected {id}, but the provider reports {}. No prompt sent.",
                    current.as_deref().unwrap_or("no model")
                )));
            }
            if let Some(selected) = live.into_iter().find(|m| m.id == *id) {
                lock(&self.thread).confirm_main_model(selected.id, selected.name)?;
            }
        }
        Ok(())
    }

    pub(super) fn observe_model(&mut self, options: &[acp::SessionConfigOption]) {
        self.tokens.runs_on(options);
        let Some(wanted) = lock(&self.thread).meta().model.clone() else {
            return;
        };
        let (_, reported) =
            crate::workers::select_options(options, acp::SessionConfigOptionCategory::Model);
        if let Some(actual) = reported {
            let changed = actual != wanted
                || self.model_target(&wanted, options).ok().as_ref() != Some(&wanted);
            self.model_change = changed.then(|| format!(
                "The provider changed the selected model ({wanted}). It now reports {actual}. Check the reply before continuing."
            ));
        }
    }
}
