use super::*;
use harness_acp::AcpError;

pub(super) fn quota_rejection(error: &AcpError) -> bool {
    matches!(error,AcpError::Rpc{code,message} if *code==429 ||
        matches!(message.trim(),"usage_limit_reached"|"rate_limit_exceeded"|"quota_exceeded"))
}

impl Workers {
    pub(super) fn approved_reserve(
        &self,
        assignment: &RoleAssignment,
        current: Option<&str>,
        pick: &Selection,
    ) -> Result<String, String> {
        let context = &self.0.context;
        let role = assignment.role;
        let latest =
            crate::settings::worker_settings(&context.global_settings, &context.project, role)?;
        let settings = &latest.settings;
        let backup = settings
            .roles
            .reserve_models
            .as_ref()
            .and_then(|map| map.get(role.name()))
            .filter(|item| {
                item.provider.as_ref() == Some(&assignment.provider) && !latest.project_model
            })
            .and_then(|item| item.model.as_deref())
            .filter(|model| !model.is_empty() && Some(*model) != current)
            .ok_or("Usage limit reached. No approved reserve model for this role and provider.")?;
        let (now, _, _, allowed) = self.resolve(settings, role, pick.clone())?;
        if now != *assignment {
            return Err("The worker route changed during quota recovery.".into());
        }
        if !allowed.models.iter().any(|m| m.id == backup) {
            return Err(
                "Usage limit reached. Reserve model unavailable or excluded by project.".into(),
            );
        }
        Ok(backup.into())
    }

    pub(super) fn record_reserve(
        &self,
        id: &str,
        assignment: &RoleAssignment,
        backup: &str,
        record: &Tagged,
    ) -> Result<(), String> {
        {
            let mut table = self.table();
            let entry = table.get_mut(id).ok_or("Worker no longer active.")?;
            if entry.stop_asked.load(Ordering::Acquire) || !entry.messages.is_empty() {
                return Err("Worker stopped or received a message before switching models.".into());
            }
            entry.status.ran_on = Some(backup.into());
            entry.status.model_set = true;
            entry.status.routing_reason = Some(format!(
                "Usage limit reached. Switched to approved reserve {backup}."
            ));
        }
        record(ThreadEvent::WorkerStarted {
            worker: id.into(),
            role: assignment.role,
            provider: assignment.provider.clone(),
            model: Some(backup.into()),
            model_set: true,
        });
        Ok(())
    }
}
