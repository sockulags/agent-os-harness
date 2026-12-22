use super::*;

// Retire an unchanged draft if validation or provider selection fails before publication.
struct Unpublished(Option<crate::worktree::PreparedCheckout>);

impl Drop for Unpublished {
    fn drop(&mut self) {
        if let Some(copy) = self.0.take() {
            copy.discard();
        }
    }
}

impl SessionDeps {
    /// Reject a known unusable provider before creating an isolated checkout.
    /// Calls after checkout still apply the fresh settings and probe.
    pub fn preflight_main_agent(&self, provider: &str) -> Result<(), SessionError> {
        self.main_provider(provider).map(drop)
    }

    fn main_provider(&self, provider: &str) -> Result<ProviderDefinition, SessionError> {
        let definition = self.provider(provider)?;
        let choice = main_agent_choices(self.probe.as_ref(), std::slice::from_ref(&definition))
            .pop()
            .expect("one provider gives one choice");
        if let Some(reason) = choice.reason {
            return Err(SessionError::NotPickable {
                provider: provider.to_owned(),
                reason,
            });
        }
        Ok(definition)
    }
}

impl ThreadSession {
    pub fn from_prepared(
        deps: SessionDeps,
        provider: &str,
        mut prepared: crate::worktree::PreparedCheckout,
        title: &str,
        picked: ThreadChoice,
    ) -> Result<Option<Self>, SessionError> {
        let Some(copy) = prepared.for_send(&deps.settings, provider, || {
            deps.preflight_main_agent(provider).is_ok()
        }) else {
            prepared.discard();
            return Ok(None);
        };
        Self::create_inner(
            deps,
            provider,
            Some(copy.path.clone()),
            title,
            picked,
            Some(prepared),
            Some(copy),
        )
        .map(Some)
    }

    /// Makes the thread without running a turn yet; `send` with the first message runs it.
    /// `title_from` names the thread.
    pub fn create(
        deps: SessionDeps,
        provider: &str,
        project: Option<PathBuf>,
        title_from: &str,
        picked: ThreadChoice,
    ) -> Result<Self, SessionError> {
        Self::create_inner(deps, provider, project, title_from, picked, None, None)
    }

    /// Only admission knows whether it just created an isolated worktree.
    pub fn after_checkout(
        deps: SessionDeps,
        provider: &str,
        requested: Option<&Path>,
        project: Option<PathBuf>,
        title_from: &str,
        picked: ThreadChoice,
    ) -> Result<Self, SessionError> {
        let checked = project
            .as_deref()
            .filter(|path| requested.is_some_and(|source| source != *path))
            .and_then(crate::worktree::CheckedCheckout::fresh_baseline);
        Self::create_inner(deps, provider, project, title_from, picked, None, checked)
    }

    fn create_inner(
        mut deps: SessionDeps,
        provider: &str,
        project: Option<PathBuf>,
        title_from: &str,
        picked: ThreadChoice,
        prepared: Option<crate::worktree::PreparedCheckout>,
        checked: Option<crate::worktree::CheckedCheckout>,
    ) -> Result<Self, SessionError> {
        let mut unpublished = Unpublished(prepared);
        let trust = picked.trust;
        if let Some(copy) = &checked {
            deps.settings = crate::settings::for_prepared(&deps.settings, copy)
                .map_err(SessionError::Settings)?;
        } else if let Some(project) = &project {
            deps.settings = crate::settings::for_project(&deps.settings, project)
                .map_err(SessionError::Settings)?;
        }
        let work_skill = deps.work_skill()?;
        let definition = deps.main_provider(provider)?;
        let title: String = title_from
            .lines()
            .next()
            .unwrap_or_default()
            .chars()
            .take(80)
            .collect();
        let project_text = project.as_ref().map(|path| path.display().to_string());
        let thread =
            deps.store()
                .create_with_choice(&title, provider, project_text.as_deref(), picked)?;
        unpublished.0 = None;
        let id = thread.meta().id.clone();
        let cwd = match project {
            Some(project) => project,
            None => {
                let scratch = deps.home.join("scratch").join(&id);
                std::fs::create_dir_all(&scratch)?;
                scratch
            }
        };
        let config = RunConfig {
            project: cwd.clone(),
            work_skill: work_skill.clone(),
            settings: deps.settings.gate.clone(),
            trust,
            home: deps.home.clone(),
        };
        let gate = match checked {
            Some(copy) => RunGate::resume(
                config,
                RunState {
                    opened_stamp: Some(copy.stamp),
                    base_commit: Some(copy.commit),
                    ..Default::default()
                },
            ),
            None => RunGate::open(config),
        }
        .map_err(SessionError::Gate)?;
        Self::assemble(deps, thread, gate, definition, cwd, work_skill)
    }
}
