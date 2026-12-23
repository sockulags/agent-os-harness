use super::*;

impl Workers {
    pub(super) fn builder_input(
        &self,
        role: Role,
        id: &str,
    ) -> Result<(Option<Worktree>, Option<worktree::PendingBuilder>), String> {
        if role != Role::Builder {
            return Ok((None, None));
        }
        let ctx = &self.0.context;
        if let Some(input) = worktree::PendingBuilder::capture(&ctx.project) {
            return Ok((None, Some(input)));
        }
        Ok((
            Some(worktree::create(&ctx.project, &ctx.worktrees.join(id))?),
            None,
        ))
    }

    /// Hold the worker slot across Git, without holding admission or the worker
    /// table. Stop during checkout waits for registration and skips the agent.
    async fn checkout_builder(
        &self,
        id: &str,
        input: worktree::PendingBuilder,
    ) -> Result<(PathBuf, crate::settings::WorkerSettings), String> {
        let ctx = &self.0.context;
        let path = ctx.worktrees.join(id);
        let source = ctx.project.clone();
        let tree = tokio::task::spawn_blocking(move || input.checkout(&source, &path))
            .await
            .map_err(|e| format!("could not make a working copy for the worker: {e}"))??;
        let cwd = tree.path.clone();
        self.table()
            .get_mut(id)
            .ok_or_else(|| format!("no worker {id} in this run"))?
            .worktree = Some(tree);
        // A project or global policy can change while Git is running.
        let current =
            crate::settings::worker_settings(&ctx.global_settings, &ctx.project, Role::Builder)?;
        Self::worker_limit(&current.settings)?;
        Ok((cwd, current))
    }

    pub(super) async fn start_admitted(
        &self,
        id: &str,
        current: crate::settings::WorkerSettings,
        pending: Option<worktree::PendingBuilder>,
    ) -> Option<(PathBuf, crate::settings::WorkerSettings)> {
        if self.stopped_before_start(id) {
            return None;
        }
        if let Some(input) = pending {
            return match self.checkout_builder(id, input).await {
                Ok(result) if !self.stopped_before_start(id) => Some(result),
                Ok(_) => None,
                Err(reason) => {
                    self.finish(id, Err(reason)).await;
                    None
                }
            };
        }
        let cwd = {
            let table = self.table();
            let entry = table.get(id)?;
            match entry.task.role {
                Role::Builder => entry.worktree.as_ref().map(|tree| tree.path.clone()),
                _ => Some(self.0.context.project.clone()),
            }
        };
        let Some(cwd) = cwd else {
            self.finish(id, Err("A builder needs an isolated worktree.".into()))
                .await;
            return None;
        };
        Some((cwd, current))
    }
}
