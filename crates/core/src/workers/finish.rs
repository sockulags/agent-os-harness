//! Changes a worker's state and records its end.
use super::*;

impl Workers {
    pub(super) fn stopped_before_start(&self, id: &str) -> bool {
        let stopped = self
            .table()
            .get(id)
            .is_some_and(|entry| entry.stop_asked.load(Ordering::Acquire));
        if stopped {
            self.finish_now(id, WorkerState::Stopped, "stopped before it started".into());
        }
        stopped
    }

    pub(super) fn set_state(&self, id: &str, state: WorkerState) {
        if let Some(entry) = self.table().get_mut(id) {
            entry.status.state = state;
        }
        self.0.changed.notify_waiters();
    }

    pub(super) fn finish_now(&self, id: &str, mut state: WorkerState, mut report: String) {
        let files = {
            let mut table = self.table();
            match table.get_mut(id) {
                Some(entry) => {
                    if let Some(tree) = &entry.worktree {
                        entry.status.files = tree.changed_files().unwrap_or_default();
                    }
                    if entry.stop_asked.load(Ordering::Acquire) {
                        state = WorkerState::Stopped;
                        report = entry
                            .stop_note
                            .take()
                            .unwrap_or_else(|| "stopped by the main agent or the user".into());
                    }
                    entry.slot = None;
                    entry.status.state = state;
                    entry.status.report = Some(report.clone());
                    entry.live = None;
                    entry.process = None;
                    entry.status.files.clone()
                }
                None => Vec::new(),
            }
        };
        (self.0.context.record)(
            None,
            ThreadEvent::WorkerFinished {
                worker: id.to_owned(),
                state,
                report,
                files,
            },
        );
        self.0.changed.notify_waiters();
    }

    pub(super) async fn finish(&self, id: &str, result: Result<String, String>) {
        let process = self
            .table()
            .get_mut(id)
            .and_then(|entry| entry.process.take());
        if let Some(agent) = process {
            agent.stop().await;
        }
        let (state, report) = match result {
            Ok(report) => (WorkerState::Done, report),
            Err(reason) => (WorkerState::Failed, reason),
        };
        self.finish_now(id, state, report);
    }
}
