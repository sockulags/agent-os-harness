use super::*;

impl ThreadSession {
    pub(super) fn review_is_stale(&self, state: &RunState) -> bool {
        state.review_stamp.as_ref().is_some_and(|stamp| {
            crate::run_gate::review_stamp(&self.cwd, state.last_change_ms).as_ref() != Some(stamp)
        })
    }

    /// The desktop keeps the same thread slot while the reviewer and lead take
    /// turns. A completed report is consumed at most once in this chain.
    pub async fn follow_reviews(&mut self, stopped: &AtomicBool) {
        let mut rounds = 0;
        loop {
            let state = self.hub.state();
            let Some(worker) = state
                .blocked
                .as_ref()
                .filter(|b| b.needs_review)
                .and_then(|b| b.worker.clone())
            else {
                return;
            };
            if self.hub.on_hold()
                || stopped.load(Ordering::SeqCst)
                || state.delivered_review.as_ref() == Some(&worker)
            {
                return;
            }
            let Some(row) = self.workers.review_result(&worker).await else {
                return;
            };
            if row.state != WorkerState::Done
                || self.hub.on_hold()
                || stopped.load(Ordering::SeqCst)
            {
                return;
            }
            let Some(report) = row.report else { return };
            let action = crate::review::action(&report);
            if action == crate::review::ReviewAction::Unclassified {
                return;
            }
            if self.review_is_stale(&state) {
                if !self.next_review() {
                    return;
                }
                continue;
            }
            if rounds >= self.hub.review_rounds() {
                let reason = format!(
                    "{rounds} review rounds in a row asked for fixes. Read the latest review and decide how to continue."
                );
                let _ = self.record(crate::run_gate::gate_event(
                    "review-rounds",
                    "automatic review fixes",
                    harness_contracts::Decision::Blocked,
                    &reason,
                ));
                if let Some(notify) = &self.deps.notify {
                    notify(&self.id());
                }
                return;
            }
            rounds += 1;
            let Ok(outcome) = self.send_input(None, Vec::new()).await else {
                return;
            };
            if outcome.stop_reason != "end_turn"
                || outcome.missing.is_none()
                || self
                    .hub
                    .state()
                    .blocked
                    .as_ref()
                    .and_then(|b| b.worker.as_ref())
                    == Some(&worker)
            {
                return;
            }
        }
    }

    pub(super) fn next_review(&mut self) -> bool {
        if let Err(reason) = self.start_review() {
            self.hub.review_attempt(Err(reason));
            let _ = lock(&self.thread).save_run_state(&self.hub.state());
            if let Some(notify) = &self.deps.notify {
                notify(&self.id());
            }
            return false;
        }
        true
    }
}
