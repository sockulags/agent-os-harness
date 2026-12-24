//! Whether a message reached the agent, and what waits behind it.
use super::*;

pub(super) struct Inbox {
    changed: Arc<tokio::sync::Notify>,
    pub(super) waiting: Box<dyn Fn() -> bool + Send + Sync>,
}

impl Inbox {
    pub(super) async fn pending(&self) {
        loop {
            let changed = self.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            if (self.waiting)() {
                return;
            }
            changed.await;
        }
    }
}

impl ThreadSession {
    /// Spec 73: sends messages into the running turn.
    pub fn steerer(&self) -> Steerer {
        Steerer {
            sender: self.steer_sender.clone(),
            running: Arc::clone(&self.running),
            steers: Arc::clone(&self.steers),
        }
    }

    pub fn watch_inbox(
        &mut self,
        changed: Arc<tokio::sync::Notify>,
        waiting: impl Fn() -> bool + Send + Sync + 'static,
    ) {
        self.inbox = Some(Inbox {
            changed,
            waiting: Box::new(waiting),
        });
    }

    pub fn on_delivery(&mut self, receipt: impl FnOnce() + Send + Sync + 'static) {
        self.receipt = Some(Box::new(receipt));
    }

    /// Work on a message shows that it arrived, also when the turn never gets to its end.
    pub(super) fn confirm_delivery(&mut self, update: &acp::SessionUpdate) {
        if matches!(
            update,
            acp::SessionUpdate::AgentMessageChunk(_)
                | acp::SessionUpdate::AgentThoughtChunk(_)
                | acp::SessionUpdate::ToolCall(_)
                | acp::SessionUpdate::Plan(_)
        ) {
            self.delivered();
        }
    }

    pub(super) fn delivered(&mut self) {
        if let Some(receipt) = self.receipt.take() {
            receipt();
        }
    }

    pub fn clear_delivery(&mut self) {
        self.inbox = None;
        self.receipt = None;
    }
}
