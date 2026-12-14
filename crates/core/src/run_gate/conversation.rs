use super::*;

pub(super) const CONTINUE: &str = "The active plan advanced and still has unfinished steps. Continue the next authorized step now. Keep the agreed scope and permissions. If a decision is required, ask once and work on independent steps. Do not retry a blocked step or repeat completed work. Update the plan and verify the result.";

#[derive(Default)]
pub(super) struct Progress {
    completed: usize,
    latest: Option<(u64, usize, usize)>,
}

impl RunHub {
    pub(crate) fn plan_progress(&self, statuses: impl Iterator<Item = String>) -> u64 {
        let mut gate = self.0.lock();
        gate.task_list_written();
        let revision = gate.state.plan_revision;
        let (mut done, mut remaining) = (0, 0);
        for status in statuses {
            match status.as_str() {
                "completed" => done += 1,
                "pending" | "in_progress" | "inProgress" => remaining += 1,
                _ => {
                    gate.progress.latest = None;
                    return revision;
                }
            }
        }
        gate.progress.latest = Some((revision, done, remaining));
        revision
    }
}

impl RunGate {
    pub(super) fn start_conversation_turn(&mut self) {
        self.progress = Progress::default();
        let state = &mut self.state;
        // An idle chat does not own edits made between messages in a shared checkout.
        if state.phase == RunPhase::Open
            && !state.edited
            && state.run.is_none()
            && state.quality_issue.is_none()
            && state.blocked.is_none()
            && state.last_change_ms.is_none()
            && state.decisions.is_none()
            && state.interrupted != Some(true)
            && !state.paused
            && let Some(tree) = snapshot(&self.project)
        {
            state.opened_stamp = Some(tree.stamp);
            state.base_commit = tree.commit;
        }
    }

    pub(super) fn continue_plan(&mut self) -> bool {
        let Some((revision, done, remaining)) = self.progress.latest.take() else {
            return false;
        };
        let advanced = done > self.progress.completed;
        self.progress.completed = self.progress.completed.max(done);
        let state = &self.state;
        advanced
            && remaining > 0
            && state.phase == RunPhase::Begun
            && state.run.is_some()
            && state.acceptance.is_some()
            && revision == state.plan_revision
            && (!self.run_rules() || state.plan_approved)
            && !state.ending
            && !state.paused
            && state.user_paused != Some(true)
            && state.interrupted != Some(true)
            && !self.awaiting_lucas
            && !closing(state)
            && state.blocked.is_none()
            && state.follow_ups < self.config.settings.follow_up_limit
    }
}
