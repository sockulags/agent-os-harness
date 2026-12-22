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
    /// A turn of the agent's own is in the ledger without its end.
    pub(super) open: bool,
    /// The work was stopped on purpose. Rows still waiting in the queue are stopped too.
    pub(super) halted: bool,
    unattended: bool,
    /// The event stream ended, so the process is gone.
    gone: bool,
    lost: Vec<String>,
}

impl Helpers {
    pub(super) fn call_attention(&self) {
        lock(&self.0).unattended = true;
        ATTENTION.notify_one();
    }

    /// Notes the start of a turn the agent took by itself. True while such a turn goes on.
    pub(super) fn notes_turn(&self, event: &AgentEvent) -> bool {
        if let acp::SessionUpdate::ToolCall(call) = &event.notification.update
            && call.tool_call_id.0.starts_with(TURN)
        {
            lock(&self.0).halted = false;
            self.add(&call.tool_call_id.0, TITLE, &event.provider);
            return true;
        }
        lock(&self.0).rows.keys().any(|id| id.starts_with(TURN))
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
        state.gone = true;
        state.lost.extend(lost);
        let call = !state.lost.is_empty();
        drop(state);
        if call {
            self.call_attention();
        }
    }

    /// After a prompt was answered, its end also closed any turn before it.
    pub(super) fn turn_done(&self) {
        let mut state = lock(&self.0);
        state.halted = false;
        state.open = state.rows.keys().any(|id| id.starts_with(TURN));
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

/// How the sidebar names a turn the agent took by itself.
const TITLE: &str = "Continuing after background work";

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

    pub(in crate::session) fn own_turn_started(&mut self, id: &str) -> Result<(), SessionError> {
        self.flush()?;
        self.helpers.add(id, TITLE, &self.provider.id);
        lock(&self.helpers.0).open = true;
        Ok(())
    }

    pub(in crate::session) fn own_turn_ended(
        &mut self,
        id: &str,
        status: &str,
    ) -> Result<(), SessionError> {
        if SubagentStatus::from_acp(status).active() {
            return Ok(());
        }
        self.flush()?;
        self.helpers.update(id, status);
        let open = std::mem::take(&mut lock(&self.helpers.0).open);
        // During a prompt the turn goes on, and the prompt's answer ends it.
        if !open || self.running.load(Ordering::SeqCst) {
            return Ok(());
        }
        self.record(match status {
            "failed" => ThreadEvent::Error {
                message: "The agent could not finish its answer to a background command.".into(),
            },
            "stopped" => turn_ended("cancelled"),
            _ => turn_ended("end_turn"),
        })
    }

    /// The queue was read. Rows it brought back are ended when their work was stopped or lost.
    pub(super) async fn settle_helpers(&mut self) {
        let (halted, gone) = {
            let mut state = lock(&self.helpers.0);
            state.unattended = false;
            (state.halted, std::mem::take(&mut state.gone))
        };
        if halted {
            self.helpers.close(&self.hub, "stopped");
        }
        if gone {
            let lost = self.helpers.close(&self.hub, "failed");
            lock(&self.helpers.0).lost.extend(lost);
            // The next message starts the agent again.
            self.stop_agent().await;
        }
    }

    /// Writes what the agent did by itself since its last prompt. Returns a message for the
    /// thread when its process ended with work left, but never two in a row.
    pub async fn attend(&mut self) -> Result<Option<String>, SessionError> {
        if !std::mem::take(&mut lock(&self.helpers.0).unattended) {
            return Ok(None);
        }
        let read = self.reclaim_events().await;
        let (lost, cut) = {
            let mut state = lock(&self.helpers.0);
            let working = state.rows.keys().any(|id| id.starts_with(TURN));
            let cut = !working && std::mem::take(&mut state.open);
            state.unattended = false;
            (std::mem::take(&mut state.lost), cut)
        };
        if cut {
            self.flush()?;
            self.record(turn_ended("cancelled"))?;
        }
        self.listen();
        read?;
        if let Some(notify) = &self.deps.notify {
            notify(&self.id());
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

fn turn_ended(reason: &str) -> ThreadEvent {
    ThreadEvent::TurnEnded {
        stop_reason: reason.into(),
    }
}
