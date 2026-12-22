//! A provider's own Agent/Task calls can outlive its prompt response.
use super::*;
use harness_acp::tasks::{TASK, TURN};
use harness_contracts::{ActiveWorker, SubagentStatus};

mod attend;
pub use attend::ATTENTION;

pub(super) type Live = Arc<Mutex<Option<(Arc<AgentConnection>, acp::SessionId)>>>;

/// Stops the running turn from outside the session, such as from the UI's stop button.
#[derive(Clone)]
pub struct Canceller {
    live: Live,
    helpers: Helpers,
    hub: RunHub,
}

impl Canceller {
    /// Spec 56: the main agent's provider and process id while its process runs.
    pub fn process(&self) -> Option<(String, u32)> {
        let live = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let (agent, _) = live.as_ref()?;
        Some((agent.provider().to_owned(), agent.pid()?))
    }

    /// Spec 57: stops the running turn and the agent's process. The next message starts the
    /// agent again and loads its session.
    pub async fn stop_process(&self) {
        self.helpers.stop(&self.hub);
        let live = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        if let Some((agent, session)) = live {
            let _ = agent.cancel(&session);
            agent.stop().await;
        }
    }

    pub fn cancel(&self) {
        self.helpers.stop(&self.hub);
        let live = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some((agent, session)) = live {
            let _ = agent.cancel(&session);
        }
    }
}

/// Only live provider events populate this map. A stale tool call in a restored
/// transcript cannot keep the thread busy or reserve a parallel thread slot.
#[derive(Clone, Default)]
pub(super) struct Helpers(Arc<Mutex<attend::State>>);

impl Helpers {
    pub(super) fn active(&self) -> bool {
        !lock(&self.0).rows.is_empty()
    }

    pub(super) fn observe(&self, event: &ThreadEvent, provider: &str) {
        match event {
            ThreadEvent::Subagent { id, title } => {
                self.add(id, title, provider);
            }
            ThreadEvent::ToolCall { id, status, .. }
            | ThreadEvent::ToolCallUpdate {
                id,
                status: Some(status),
                ..
            } => {
                self.update(id, status);
            }
            _ => {}
        }
    }

    pub(super) fn add(&self, id: &str, title: &str, provider: &str) {
        // A background command or a turn is reported once it runs.
        let state = if id.starts_with(TASK) || id.starts_with(TURN) {
            WorkerState::Running
        } else {
            WorkerState::Queued
        };
        lock(&self.0).rows.insert(
            id.to_owned(),
            ActiveWorker {
                id: format!("helper:{id}"),
                provider: provider.into(),
                model: None,
                title: Some(title.to_owned()),
                state,
            },
        );
    }

    pub(super) fn update(&self, id: &str, status: &str) -> bool {
        let mut live = lock(&self.0);
        let Some(row) = live.rows.get_mut(id) else {
            return false;
        };
        let status = SubagentStatus::from_acp(status);
        if !status.active() {
            live.rows.remove(id);
            live.last = Some(Instant::now());
        } else if status == SubagentStatus::InProgress {
            row.state = WorkerState::Running;
        }
        true
    }

    fn late_update(&self, update: &acp::SessionUpdate, cwd: &Path) -> Option<ThreadEvent> {
        let (id, status, title, content) = match update {
            acp::SessionUpdate::ToolCallUpdate(update) => (
                &update.tool_call_id.0,
                call_status(update)?,
                update.fields.title.as_ref(),
                update.fields.content.as_deref(),
            ),
            acp::SessionUpdate::ToolCall(call) => (
                &call.tool_call_id.0,
                plain(&call.status),
                Some(&call.title),
                Some(call.content.as_slice()),
            ),
            _ => return None,
        };
        // The words of a turn wait in the queue, so its end must wait behind them.
        (!id.starts_with(TURN) && self.update(id, &status)).then(|| ThreadEvent::ToolCallUpdate {
            id: id.to_string(),
            status: Some(status),
            title: title.cloned(),
            diffs: content
                .map(|c| crate::media::diffs_of(c, Some(cwd)))
                .unwrap_or_default(),
        })
    }

    pub(super) fn stop(&self, hub: &RunHub) {
        self.close(hub, "stopped");
        let mut state = lock(&self.0);
        state.halted = true;
    }
}

/// The status in an update. ACP cannot say that work was stopped, see `harness_acp::tasks`.
pub(super) fn call_status(update: &acp::ToolCallUpdate) -> Option<String> {
    let status = plain(update.fields.status.as_ref()?);
    Some(if harness_acp::tasks::stopped(update.meta.as_ref()) {
        "stopped".into()
    } else {
        status
    })
}

/// A helper whose agent ended with Harness. The thread offers to continue lost commands.
pub(super) fn orphaned(id: String) -> ThreadEvent {
    let status = if id.starts_with(TASK) {
        "interrupted"
    } else {
        "stopped"
    };
    ended(id, status)
}

fn ended(id: String, status: &str) -> ThreadEvent {
    ThreadEvent::ToolCallUpdate {
        id,
        status: Some(status.into()),
        title: None,
        diffs: vec![],
    }
}

impl Canceller {
    pub fn has_helpers(&self) -> bool {
        self.helpers.active()
    }

    pub fn active_helpers(&self) -> Vec<ActiveWorker> {
        lock(&self.helpers.0).rows.values().cloned().collect()
    }
}

mod background;
pub(super) use background::Background;

impl ThreadSession {
    pub fn canceller(&self) -> Canceller {
        Canceller {
            live: self.live.clone(),
            helpers: self.helpers.clone(),
            hub: self.hub.clone(),
        }
    }
}

#[cfg(test)]
mod tests;
