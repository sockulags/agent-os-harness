//! Checks a task and starts its worker in the background.
use super::*;

impl Workers {
    /// Spec 31 to 33: checks the role and starts the worker in the background.
    pub fn delegate(&self, role: &str, brief: &str) -> Result<WorkerStatus, String> {
        self.delegate_task(role, brief, None, None, Pick::default())
    }

    /// `delegate` with the plain-words title and the issue or unit the thread view shows (spec 59).
    pub fn delegate_task(
        &self,
        role: &str,
        brief: &str,
        title: Option<String>,
        group: Option<String>,
        pick: Pick,
    ) -> Result<WorkerStatus, String> {
        let group = if let Some(name) = group {
            let name = name.trim().to_owned();
            let definition = (self.0.context.check_group)(&name)?.map(|node| node.task);
            Some(TaskGroup { name, definition })
        } else {
            None
        };
        self.delegate_scoped(role, brief, title, group, Selection::Task(pick))
    }

    pub(crate) fn delegate_scoped(
        &self,
        role: &str,
        brief: &str,
        title: Option<String>,
        group: Option<TaskGroup>,
        pick: Selection,
    ) -> Result<WorkerStatus, String> {
        let stop_asked = Arc::new(AtomicBool::new(false));
        let context = &self.0.context;
        let role = Role::from_name(role).ok_or_else(|| {
            format!("no role named `{role}`; roles are reader, builder, verifier, reviewer, judge")
        })?;
        if brief.trim().is_empty() {
            return Err("the brief is empty; give the files, the target shape and the check that decides done".into());
        }
        let evidence = self
            .0
            .hub
            .as_ref()
            .filter(|_| role == Role::Verifier)
            .and_then(|hub| gate::verifier_folder(&context.project, hub.state()));
        let plan_revision = (context.worker_plan)(role)?;
        if let Selection::Retry {
            plan_revision: previous,
            ..
        } = &pick
            && *previous != plan_revision
        {
            return Err(REPLACED_PLAN.into());
        }
        let cached = if matches!(pick, Selection::Retry { .. }) {
            let current = self.effective_settings()?;
            Self::worker_limit(&current)?;
            current
        } else {
            self.settings()
        };
        let settings = &cached;
        let (assignment, routing_reason, ..) = self.resolve(settings, role, pick.clone())?;
        self.check_current_policy(&assignment.provider)?;
        crate::mcp::extra_servers(&settings.mcp_servers, role.into())?;
        let asks = context.asker.is_some() && settings.gate.worker_questions;
        let prompt = worker_prompt(&context.work_skill, role, brief, asks)?;

        let id = format!("w{}", self.0.next.fetch_add(1, Ordering::SeqCst));
        let (worktree, pending) = self.builder_input(role, &id)?;
        let status = WorkerStatus {
            routing_reason: Some(routing_reason.clone()),
            id: id.clone(),
            role,
            provider: assignment.provider.clone(),
            model: assignment.model.clone(),
            ran_on: None,
            model_set: false,
            state: WorkerState::Queued,
            report: None,
            files: Vec::new(),
            input_tokens: 0,
            output_tokens: 0,
        };
        let stop_signal = Arc::new(Notify::new());
        self.table().insert(
            id.clone(),
            Entry {
                slot: None,
                status: status.clone(),
                live: None,
                process: None,
                stop_asked,
                stop_signal: Arc::clone(&stop_signal),
                worktree,
                accepted: false,
                delivery: Delivery::Untracked,
                task: Task {
                    aside: matches!(pick, Selection::Aside),
                    plan_revision,
                    role,
                    brief: brief.to_owned(),
                    title: title.clone(),
                    group: group.clone(),
                },
                messages: Vec::new(),
                message_signal: Arc::new(Notify::new()),
                stop_note: None,
            },
        );
        (context.record)(
            None,
            ThreadEvent::WorkerQueued {
                retry_of: match &pick {
                    Selection::Retry { previous_id, .. } => Some(previous_id.clone()),
                    _ => None,
                },
                routing_reason: Some(routing_reason),
                worker: id.clone(),
                role,
                provider: assignment.provider.clone(),
                title,
                group: group.map(|group| group.name),
            },
        );
        let workers = self.clone();
        tokio::spawn(async move {
            let current = tokio::select! {
                biased;
                () = stop_signal.notified() => {
                    workers.finish_now(&id, WorkerState::Stopped, "stopped before it started".into());
                    return;
                }
                result = workers.admit(&id, role) => match result {
                    Ok(current) => current,
                    Err(reason) => {
                        workers.finish(&id, Err(reason)).await;
                        return;
                    }
                },
            };
            let Some((cwd, current)) = workers.start_admitted(&id, current, pending).await else {
                return;
            };
            let result = workers
                .run(&id, current, pick, &cwd, &prompt, evidence)
                .await;
            workers.finish(&id, result).await;
        });
        Ok(status)
    }
}
