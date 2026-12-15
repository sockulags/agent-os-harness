use super::*;
use harness_acp::{Gate, GateDecision, GateRequest};
use harness_contracts::ThreadMode;

pub(super) fn mode_choice(meta: &harness_contracts::ThreadMeta, mode: ThreadMode) -> ThreadChoice {
    ThreadChoice {
        model: meta.model.clone(),
        thought_level: meta.thought_level.clone(),
        trust: meta.trust,
        mode: Some(mode),
    }
}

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

pub(super) fn session_mode(
    deps: &SessionDeps,
    provider: &ProviderDefinition,
    mode: ThreadMode,
) -> Option<String> {
    let choice = main_agent_choices(deps.probe.as_ref(), std::slice::from_ref(provider)).pop()?;
    match mode {
        ThreadMode::Work => choice.mode,
        ThreadMode::Explore if choice.available => choice.read_only_mode,
        _ => None,
    }
}

pub(super) fn check_mode(
    deps: &SessionDeps,
    provider: &ProviderDefinition,
    mode: ThreadMode,
) -> Result<(), SessionError> {
    if mode == ThreadMode::Work || session_mode(deps, provider, mode).is_some() {
        return Ok(());
    }
    Err(SessionError::NotPickable {
        provider: provider.id.clone(),
        reason: "Explore requires a verified read-only mode. Run the provider checks again. No prompt sent.".into(),
    })
}

fn explore_gate(_: &str, request: &GateRequest) -> GateDecision {
    match request {
        GateRequest::ReadFile { .. } => GateDecision::Allow,
        GateRequest::Permission(req)
            if matches!(
                req.tool_call.fields.kind,
                Some(acp::ToolKind::Read | acp::ToolKind::Search)
            ) =>
        {
            GateDecision::Allow
        }
        _ => GateDecision::Refuse {
            reason: "Explore blocks writes, commands and other actions.".into(),
        },
    }
}

impl ThreadSession {
    pub(super) fn matches_mode(&self, id: &str) -> bool {
        self.mode.as_deref() == Some(id)
    }

    pub(super) fn exploring(&self) -> bool {
        self.explore.load(Ordering::SeqCst)
    }

    pub(super) fn connection_gate(&self) -> Arc<dyn Gate> {
        if self.exploring() {
            Arc::new(explore_gate)
        } else {
            Arc::new(self.hub.clone())
        }
    }

    pub async fn apply_mode(&mut self, mode: ThreadMode) -> Result<(), SessionError> {
        // The picker can still show the previous turn's trust and model.
        let queued = self.choice.peek();
        let choice = match queued.clone() {
            Some(pending) => ThreadChoice {
                mode: Some(mode),
                ..pending
            },
            None => mode_choice(lock(&self.thread).meta(), mode),
        };
        self.apply_selection(choice).await?;
        let mut current = self.choice.lock();
        if *current == queued {
            *current = None;
        }
        Ok(())
    }

    pub async fn apply_choice(&mut self) -> Result<(), SessionError> {
        let Some(choice) = self.choice.take() else {
            return Ok(());
        };
        self.apply_selection(choice).await
    }

    async fn apply_selection(&mut self, choice: ThreadChoice) -> Result<(), SessionError> {
        self.own_thread()?;
        let before = lock(&self.thread).meta().clone();
        let mode = choice.mode.unwrap_or(before.mode);
        let switch = mode != before.mode;
        if switch {
            check_mode(&self.deps, &self.provider, mode)?;
            if self.workers.all().iter().any(|w| !w.state.finished()) {
                return Err(SessionError::Gate(
                    "Finish or stop active workers before switching mode.".into(),
                ));
            }
        }
        let restart =
            switch || before.model != choice.model || before.thought_level != choice.thought_level;
        if restart && self.agent_running() {
            self.stop_agent().await;
        }
        let trust = choice.trust;
        let replacement = if switch {
            Some(self.deps.mcp.register(Arc::new(ThreadTools {
                explore: mode == ThreadMode::Explore,
                hub: self.hub.clone(),
                workers: self.workers.clone(),
                checks: self.checks.clone(),
                project: self.cwd.clone(),
                settings: self.settings_access.clone(),
            }))?)
        } else {
            None
        };
        if let Err(error) = lock(&self.thread).set_choice(choice) {
            if let Some(token) = replacement {
                self.deps.mcp.unregister(&token);
            }
            return Err(error.into());
        }
        self.hub.set_trust(trust);
        if let Some(token) = replacement {
            self.deps.mcp.unregister(&self.mcp_session);
            self.mcp_session = token;
            self.mode = session_mode(&self.deps, &self.provider, mode);
            self.explore
                .store(mode == ThreadMode::Explore, Ordering::SeqCst);
            self.rules_told = None;
            self.context_sent = None;
            self.mode_handover();
        }
        Ok(())
    }

    pub(super) fn mode_handover(&mut self) {
        self.first_prompt = Some(FirstPrompt::Handover {
            from: self.provider.id.clone(),
            intro: "Continue the discussion. Earlier messages are context. Act only on the current request.".into(),
        });
    }

    pub(super) async fn explore_turn(
        &mut self,
        messages: Option<&[String]>,
        attachments: Vec<MediaFile>,
    ) -> Result<TurnOutcome, SessionError> {
        check_mode(&self.deps, &self.provider, ThreadMode::Explore)?;
        let message = messages
            .ok_or_else(|| SessionError::Gate("Explore cannot continue implementation.".into()))?
            .join("\n\n");
        let context = if self.first_prompt.is_some() {
            let limits = &self.deps.settings.threads;
            let entries = lock(&self.thread).replay()?;
            handover(
                &entries,
                self.hub.plan_revision(),
                &self.provider.id,
                usize::try_from(limits.handover_messages).unwrap_or(usize::MAX),
                usize::try_from(limits.handover_chars).unwrap_or(usize::MAX),
                "Earlier discussion for reference only.",
            )
        } else {
            String::new()
        };
        let prompt = format!(
            "Explore only. Read project context, compare options and challenge assumptions in proportion to the request. Use show_html for isolated interactive prototypes and read_thread for earlier discussion. Never implement, delegate, publish or create issues. Agreement is not authorization. Ask for an explicit handoff in Work.\n\n{context}\n\n{message}"
        );
        let result = self.turn(Some(&message), prompt, attachments, None).await;
        if result.is_ok() {
            self.first_prompt = None;
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explore_denies_direct_acp_writes_even_without_a_permission_prompt() {
        let path = PathBuf::from("README.md");
        let session_id = "s".to_owned();
        assert_eq!(
            explore_gate(
                "fake",
                &GateRequest::ReadFile {
                    session_id: session_id.clone(),
                    path: path.clone()
                }
            ),
            GateDecision::Allow
        );
        assert!(matches!(
            explore_gate("fake", &GateRequest::WriteFile { session_id, path }),
            GateDecision::Refuse { .. }
        ));
    }
}
