use super::*;

#[derive(PartialEq, Eq)]
pub(super) enum Delivery {
    Untracked,
    Pending(u64),
    Seen,
}

impl Workers {
    pub(super) fn delegate_for_lead(&self, arguments: &Value, revision: u64) -> ToolOutcome {
        let role = arguments["role"].as_str().unwrap_or_default();
        let brief = arguments["brief"].as_str().unwrap_or_default();
        let words = |key: &str| {
            arguments[key]
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
        };
        let pick = Pick {
            provider: words("provider"),
            model: words("model"),
        };
        match self.delegate_task(role, brief, words("title"), words("group"), pick) {
            Ok(status) => {
                if let Some(entry) = self.table().get_mut(&status.id) {
                    entry.delivery = Delivery::Pending(revision);
                }
                ToolOutcome::ok(
                    json!({
                        "id": status.id,
                        "provider": status.provider,
                        "routingReason": status.routing_reason,
                        "model": status.model,
                        "next": "call wait_workers with this id",
                    })
                    .to_string(),
                )
            }
            Err(reason) => ToolOutcome::refused(reason),
        }
    }

    pub(super) async fn wait_for_lead(&self, arguments: &Value) -> ToolOutcome {
        let ids: Vec<String> = arguments["ids"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
        if ids.is_empty() {
            ToolOutcome::refused("give the ids delegate returned")
        } else {
            let answers: Vec<Value> = self
                .wait(&ids)
                .await
                .into_iter()
                .map(|answer| match answer {
                    Ok(status) => {
                        if status.state.finished() {
                            self.acknowledge_result(&status.id);
                        }
                        serde_json::to_value(status).unwrap_or_default()
                    }
                    Err(reason) => json!({"error": reason}),
                })
                .collect();
            ToolOutcome::ok(Value::Array(answers).to_string())
        }
    }

    pub(crate) fn acknowledge_result(&self, id: &str) {
        if let Some(entry) = self.table().get_mut(id) {
            entry.delivery = Delivery::Seen;
        }
    }

    pub(crate) fn result_seen(&self, id: &str) -> bool {
        self.table()
            .get(id)
            .is_some_and(|entry| entry.delivery == Delivery::Seen)
    }

    /// An intervening user message supersedes automatic delivery. The original
    /// reports remain available through wait_workers and in the transcript.
    pub(crate) fn clear_pending_delivery(&self) {
        for entry in self.table().values_mut() {
            if matches!(entry.delivery, Delivery::Pending(_)) {
                entry.delivery = Delivery::Untracked;
            }
        }
    }

    pub(crate) async fn delegated_results(
        &self,
        revision: u64,
        collect_all: bool,
        authorized: impl Fn() -> bool,
    ) -> Vec<WorkerStatus> {
        loop {
            let changed = self.0.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            if !authorized() {
                return Vec::new();
            }
            let (ready, running) = self.current_results(revision);
            if !running || (!collect_all && !ready.is_empty()) {
                return ready;
            }
            changed.await;
        }
    }

    pub(crate) fn current_results(&self, revision: u64) -> (Vec<WorkerStatus>, bool) {
        // Graph checks read the ledger and gate. Release the worker lock first.
        let candidates: Vec<_> = self
            .table()
            .values()
            .filter(|entry| {
                entry.delivery == Delivery::Pending(revision)
                    && !entry.task.aside
                    && !entry.accepted
                    && !entry.stop_asked.load(Ordering::Acquire)
                    && entry.status.state != WorkerState::Stopped
            })
            .map(|entry| (entry.status.clone(), entry.task.clone()))
            .collect();
        let mut ready = Vec::new();
        let mut running = false;
        for (row, task) in candidates {
            if (self.0.context.worker_plan)(row.role) != Ok(task.plan_revision)
                || task
                    .group
                    .as_ref()
                    .is_some_and(|group| group.check(&row.id, &self.0.context).is_err())
            {
                continue;
            }
            if row.state.finished() {
                ready.push(row);
            } else {
                running = true;
            }
        }
        (ready, running)
    }
}
