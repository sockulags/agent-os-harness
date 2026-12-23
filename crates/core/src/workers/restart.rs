//! Running a task again as a new worker.
use super::*;

impl Workers {
    pub fn mark_restarts(&self, view: &mut harness_contracts::ThreadView) {
        if view.workers.is_empty() {
            return;
        }
        let overrides = self.overrides();
        let graph = view.graph.as_deref_mut().unwrap_or_default();
        let settings = self.effective_settings().ok();
        for row in &mut view.workers {
            row.restart_provider = overrides.get(row.role.name()).cloned();
            row.can_restart = false;
            row.restart_models.clear();
            let Some(settings) = &settings else { continue };
            if view.run.phase == harness_contracts::RunPhase::Ended
                || view.run.user_paused == Some(true)
                || Self::worker_limit(settings).is_err()
            {
                continue;
            }
            let Ok(plan_revision) = (self.0.context.worker_plan)(row.role) else {
                continue;
            };
            let (provider, retry) = {
                let table = self.table();
                let Some(entry) = table.get(&row.id) else {
                    continue;
                };
                if row.previous_attempt == Some(true)
                    || entry.task.aside
                    || entry.task.plan_revision != plan_revision
                    || entry.status.state == WorkerState::Queued
                    || entry.task.group.as_ref().is_some_and(|group| {
                        let node = graph.iter().find(|node| node.task.id == group.name);
                        !group.current(&row.id, node)
                    })
                {
                    continue;
                }
                (
                    row.restart_provider
                        .as_ref()
                        .unwrap_or(&entry.status.provider)
                        .clone(),
                    Selection::retry(&entry.status, None, plan_revision),
                )
            };
            if let Ok((_, choice)) = self.available(settings, row.role, &provider) {
                row.restart_models = choice.models;
                row.can_restart = self.resolve(settings, row.role, retry).is_ok();
            }
        }
        for node in graph {
            node.retry = matches!(node.status.as_str(), "failed" | "stopped")
                && view
                    .workers
                    .iter()
                    .any(|worker| worker.can_restart && node.owner.as_ref() == Some(&worker.id));
        }
    }

    /// Spec 71: the user runs a worker's task again, on `model` or the role's. A worker still
    /// running stops; its report names the new one, so the main agent follows it.
    pub fn restart(&self, id: &str, model: Option<String>) -> Result<WorkerStatus, String> {
        let (task, previous) = self
            .table()
            .get(id)
            .map(|entry| (entry.task.clone(), entry.status.clone()))
            .ok_or_else(|| format!("no worker `{id}` in this run"))?;
        if let Some(group) = &task.group {
            group.check(id, &self.0.context)?;
        }
        if task.aside {
            return Err("Ask this side question again in chat.".into());
        }
        let again = self.delegate_scoped(
            task.role.name(),
            &task.brief,
            task.title,
            task.group,
            Selection::retry(&previous, model.clone(), task.plan_revision),
        )?;
        let on = model
            .or_else(|| again.model.clone())
            .unwrap_or_else(|| again.provider.clone());
        let note = format!(
            "The user ran this task again as {} on {on}; wait for that worker instead.",
            again.id
        );
        {
            let mut table = self.table();
            if let Some(entry) = table.get_mut(id) {
                entry.delivery = Delivery::Untracked;
                if entry.status.state.finished() {
                    let report = entry.status.report.take().unwrap_or_default();
                    entry.status.report = Some(format!("{report}\n\n{note}").trim().to_owned());
                } else {
                    entry.stop_note = Some(note);
                }
            }
        }
        self.stop(id)?;
        Ok(again)
    }
}
