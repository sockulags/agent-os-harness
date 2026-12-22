//! What the agent does between two prompts. When a background command finishes, the agent goes on
//! by itself. Those turns reach the ledger as they happen, and work lost with the agent's process
//! is handed back to the thread.
use super::*;

/// Told when a session has something for `ThreadSession::attend`.
pub static ATTENTION: tokio::sync::Notify = tokio::sync::Notify::const_new();

const LOST: &str = "The agent's process ended before this background work was done:";

#[derive(Default)]
pub(super) struct State {
    pub(super) rows: BTreeMap<String, ActiveWorker>,
    /// When the latest row ended. The idle clock starts there.
    pub(super) last: Option<Instant>,
    /// The work was stopped on purpose. Rows still waiting in the queue are stopped too.
    pub(super) halted: bool,
    unattended: bool,
    lost: Vec<String>,
}

impl Helpers {
    pub(super) fn call_attention(&self) {
        lock(&self.0).unattended = true;
        ATTENTION.notify_one();
    }

    /// Ends every row. A turn has no call of its own in the ledger.
    pub(super) fn close(&self, hub: &RunHub, status: &str) -> Vec<String> {
        let rows = std::mem::take(&mut lock(&self.0).rows);
        let mut titles = Vec::new();
        for (id, row) in rows {
            if !id.starts_with(TURN) {
                hub.record(ended(id, status));
            }
            titles.extend(row.title);
        }
        titles
    }

    pub(super) fn agent_gone(&self, hub: &RunHub) {
        let lost = self.close(hub, "failed");
        let mut state = lock(&self.0);
        state.lost.extend(lost);
        let call = !state.lost.is_empty();
        drop(state);
        if call {
            self.call_attention();
        }
    }

    /// Working now, or until less than `idle` ago.
    pub(in crate::session) fn active_within(&self, now: Instant, idle: Duration) -> bool {
        let state = lock(&self.0);
        !state.rows.is_empty()
            || state
                .last
                .is_some_and(|last| now.saturating_duration_since(last) < idle)
    }
}

impl Canceller {
    pub fn unattended(&self) -> bool {
        lock(&self.helpers.0).unattended
    }

    /// A thread with work in the background is not interrupted.
    pub fn mark_live(&self, view: &mut ThreadView) {
        self.helpers.mark_live(view);
    }
}

impl Helpers {
    pub(in crate::session) fn mark_live(&self, view: &mut ThreadView) {
        view.interrupted &= !self.active();
        // The ledger does not name a turn the agent took by itself, but it can be stopped too.
        for (id, row) in &lock(&self.0).rows {
            if id.starts_with(TURN) {
                view.subagents.push(harness_contracts::SubagentRow {
                    id: id.clone(),
                    title: row.title.clone().unwrap_or_default(),
                    status: SubagentStatus::InProgress,
                });
            }
        }
    }
}

impl ThreadSession {
    pub(in crate::session) fn mark_live(&self, view: &mut ThreadView) {
        self.workers.mark_restarts(view);
        self.helpers.mark_live(view);
    }

    /// The stream has ended. Retire the dead connection before the next prompt.
    pub async fn attend(&mut self) -> Result<Option<String>, SessionError> {
        let lost = {
            let mut state = lock(&self.helpers.0);
            if !std::mem::take(&mut state.unattended) {
                return Ok(None);
            }
            std::mem::take(&mut state.lost)
        };
        if self.background.is_some() {
            self.stop_agent().await;
        }
        if lost.is_empty() || self.woken_for_loss()? {
            return Ok(None);
        }
        let mut titles = lost;
        titles.dedup();
        Ok(Some(format!(
            "{LOST}\n- {}\n\nCheck what it left behind, then go on with what the user asked for. Start it again only if it is still needed. This message comes from Harness and gives no new permissions.",
            titles.join("\n- ")
        )))
    }

    fn woken_for_loss(&self) -> Result<bool, SessionError> {
        let entries = lock(&self.thread).replay()?;
        Ok(entries
            .iter()
            .rev()
            .find_map(|entry| match &entry.event {
                ThreadEvent::UserMessage { text, .. } => Some(text.starts_with(LOST)),
                _ => None,
            })
            .unwrap_or(false))
    }
}
