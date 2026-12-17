use super::*;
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

pub(super) fn check(choice: &ThreadChoice) -> Result<(), SessionError> {
    if choice.mode == Some(harness_contracts::ThreadMode::Explore) {
        return Err(SessionError::Gate(
            "Conversation modes have been retired. Start a regular chat.".into(),
        ));
    }
    Ok(())
}
impl ThreadSession {
    pub(super) fn matches_mode(&self, id: &str) -> bool {
        self.mode.as_deref() == Some(id)
    }
    pub(super) fn connection_gate(&self) -> Arc<dyn harness_acp::Gate> {
        Arc::new(self.hub.clone())
    }
    pub async fn apply_choice(&mut self) -> Result<(), SessionError> {
        let Some(choice) = self.choice.take() else {
            return Ok(());
        };
        check(&choice)?;
        self.own_thread()?;
        let before = lock(&self.thread).meta().clone();
        if (before.model != choice.model || before.thought_level != choice.thought_level)
            && self.agent_running()
        {
            self.stop_agent().await
        }
        let trust = choice.trust;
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
