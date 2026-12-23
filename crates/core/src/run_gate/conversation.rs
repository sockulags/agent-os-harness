use super::*;

pub(super) const CONTINUE: &str = "The active plan advanced and still has unfinished steps. Continue the next authorized step now. Keep the agreed scope and permissions. If a decision is required, ask once and work on independent steps. Leave steps the user has paused untouched. Do not retry a blocked step or repeat completed work. Update the plan and verify the result.";

#[derive(Default)]
pub(super) struct Progress {
    latest: Option<(u64, u32, u32)>,
}

impl RunHub {
    /// One ordinary turn may collect the reports it asked for. No stage or review is implied.
    pub(crate) fn chat_result_revision(&self) -> Option<u64> {
        let gate = self.0.lock();
        let state = &gate.state;
        (!gate.awaiting_user
            && !state.paused
            && state.user_paused != Some(true)
            && state.interrupted != Some(true)
            && !state.ending
            && !closing(state)
            && gate.config.settings.follow_up_limit > 0)
            .then_some(state.plan_revision)
    }

    pub(crate) fn result_follow_up(&self, consume: Option<u64>) -> Option<u64> {
        let mut gate = self.0.lock();
        let state = &gate.state;
        if state.phase != RunPhase::Begun
            || state.run.is_none()
            || state.acceptance.is_none()
            || (gate.run_rules() && !state.plan_approved)
            || gate.awaiting_user
            || state.paused
            || state.interrupted == Some(true)
            || state.user_paused == Some(true)
            || state.ending
            || closing(state)
            || state.follow_ups >= gate.config.settings.follow_up_limit
        {
            return None;
        }
        if let Some(revision) = consume {
            if revision != state.plan_revision {
                return None;
            }
            gate.state.follow_ups += 1;
        }
        Some(gate.state.plan_revision)
    }

    pub fn hold(&self, paused: bool) {
        let mut gate = self.0.lock();
        gate.state.user_paused = paused.then_some(true);
    }

    pub fn on_hold(&self) -> bool {
        self.0.lock().state.user_paused == Some(true)
    }

    pub fn hold_tasks(&self, tasks: Vec<harness_contracts::TaskLink>) {
        self.0.lock().state.held_tasks = (!tasks.is_empty()).then_some(tasks);
    }

    pub(crate) fn check_held(&self, group: &str) -> Result<(), String> {
        if self
            .0
            .lock()
            .state
            .held_tasks
            .iter()
            .flatten()
            .any(|task| task.id == group)
        {
            return Err(format!("{group} remains paused by the user."));
        }
        Ok(())
    }

    pub(crate) fn hold_with_reserve(&self, reserve: u8) {
        let mut gate = self.0.lock();
        gate.state.user_paused = Some(true);
        gate.state.quota_reserve = (reserve > 0).then_some(reserve);
    }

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
    /// The user wrote: check the turn's end again and establish its baseline before ACP.
    pub fn user_wrote(&mut self) -> Result<(), String> {
        self.progress = Progress::default();
        self.delivery = Default::default();
        self.granted.clear();
        let state = &mut self.state;
        // An idle chat does not own edits made between messages in a shared checkout.
        let idle = state.phase == RunPhase::Open
            && !state.edited
            && state.run.is_none()
            && state.quality_issue.is_none()
            && state.blocked.is_none()
            && state.last_change_ms.is_none()
            && state.decisions.is_none()
            && state.interrupted != Some(true)
            && !state.paused;
        // A newly isolated thread initially knows its detached HEAD. Never send
        // a prompt on that assumption alone, including after a failed first send.
        let isolated = state.phase == RunPhase::Open
            && crate::worktree::thread_root(&self.project) == Some(self.project.as_path());
        if idle || isolated {
            let tree = snapshot(&self.project);
            if isolated
                && !tree
                    .as_ref()
                    .is_some_and(|tree| tree.commit.is_some() && real(&tree.root) == self.project)
            {
                return Err(
                    "Harness cannot confirm that this is the thread's own working copy, so the agent was not started.".into(),
                );
            }
            if idle && let Some(tree) = tree {
                state.opened_stamp = Some(tree.stamp);
                state.base_commit = tree.commit;
            }
        }
        state.interrupted = None;
        self.awaiting_user = false;
        Ok(())
    }

    pub(super) fn unfinished_plan(&self) -> bool {
        self.state.acceptance.is_some()
            && self.state.progress.as_ref().is_some_and(|p| {
                p.revision == self.state.plan_revision && p.completed > 0 && p.remaining > 0
            })
    }

    pub(super) fn continue_plan(&mut self) -> bool {
        let Some((revision, done, remaining)) = self.progress.latest.take() else {
            return false;
        };
        if revision != self.state.plan_revision || self.state.phase != RunPhase::Begun {
            return false;
        }
        let previous = self
            .state
            .progress
            .as_ref()
            .filter(|progress| progress.revision == revision)
            .map_or(0, |progress| progress.completed);
        let advanced = done > previous;
        if done + remaining > 0 {
            self.state.progress = Some(harness_contracts::PlanProgress {
                revision,
                completed: previous.max(done),
                remaining,
            });
        }
        let state = &self.state;
        advanced
            && remaining as usize > state.held_tasks.as_ref().map_or(0, Vec::len)
            && state.phase == RunPhase::Begun
            && state.run.is_some()
            && state.acceptance.is_some()
            && revision == state.plan_revision
            && (!self.run_rules() || state.plan_approved)
            && !state.ending
            && !state.paused
            && state.user_paused != Some(true)
            && state.interrupted != Some(true)
            && !self.awaiting_user
            && !closing(state)
            && state.blocked.is_none()
            && state.follow_ups < self.config.settings.follow_up_limit
    }
}

impl RunGate {
    /// Spec 22: called when the agent's turn ends.
    pub fn turn_ended(&mut self) -> (TurnCheck, Vec<ThreadEvent>) {
        self.check_turn(true)
    }

    pub(super) fn check_turn(&mut self, can_finish: bool) -> (TurnCheck, Vec<ThreadEvent>) {
        if closing(&self.state) {
            return (TurnCheck::Done, self.finish());
        }
        // Spec 72: a turn that ended to wait for the user is not chased.
        if self.awaiting_user {
            self.state.follow_ups = 0;
            return (TurnCheck::Done, Vec::new());
        }
        let continue_plan = self.continue_plan();
        let verified = self.assess();
        if let Some(block) = &self.state.blocked {
            let event = gate_event("turn-end", "turn end", Decision::Blocked, &block.reason);
            return (TurnCheck::Blocked(block.reason.clone()), vec![event]);
        }
        if continue_plan && !verified {
            self.state.follow_ups += 1;
            return (
                TurnCheck::FollowUp(conversation::CONTINUE.into()),
                Vec::new(),
            );
        }
        match self.state.quality_issue.clone() {
            None => {
                let begun = self.state.phase == RunPhase::Begun
                    && !self.state.paused
                    && (self.run_rules()
                        || self.state.ending
                        || (!verified && self.delivery.shown));
                let events =
                    if begun && can_finish && (!self.unfinished_plan() || self.state.ending) {
                        self.state.verified = verified.then_some(true);
                        self.state.report_digest =
                            crate::proof::capture(&self.project, &self.state);
                        self.finish()
                    } else {
                        Vec::new()
                    };
                self.state.follow_ups = 0;
                (TurnCheck::Done, events)
            }
            Some(missing) => {
                self.state.follow_ups += 1;
                if self.state.follow_ups > self.config.settings.follow_up_limit {
                    self.state.follow_ups = 0;
                    let event = gate_event("turn-end", "turn end", Decision::Refused, &missing);
                    (TurnCheck::GiveUp(missing), vec![event])
                } else {
                    let event = gate_event("turn-end", "turn end", Decision::Asked, &missing);
                    (TurnCheck::FollowUp(missing), vec![event])
                }
            }
        }
    }
}

pub(super) fn current_artifact(
    folder: &Path,
    path: &str,
    newest: u64,
    written: u64,
    baseline: bool,
) -> bool {
    let file = folder.join(path);
    Path::new(path)
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
        && real(&file).starts_with(real(folder))
        && std::fs::metadata(&file).is_ok_and(|info| info.is_file() && info.len() > 0)
        && mtime_ms(&file).is_some_and(|time| time <= written && (baseline || time >= newest))
}

#[test]
fn recording_must_fall_between_latest_change_and_summary() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("demo.mp4");
    std::fs::write(&file, "frame").unwrap();
    let time = mtime_ms(&file).unwrap();
    let valid = |after, before| current_artifact(dir.path(), "demo.mp4", after, before, false);
    assert!(valid(time, time));
    assert!(!valid(time + 1, time + 2));
    assert!(!valid(0, time - 1));
    std::fs::write(file, "").unwrap();
    assert!(!valid(0, u64::MAX));
}
