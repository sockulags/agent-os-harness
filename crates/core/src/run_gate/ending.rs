//! `end_run`, and what a run still lacks before it may end.

use super::*;

impl RunGate {
    /// Catch shell and worker edits even if the agent registered its stage late.
    pub(super) fn changes(&self) -> (bool, Option<Snapshot>) {
        let before = self
            .state
            .begun_stamp
            .as_ref()
            .or(self.state.opened_stamp.as_ref());
        let tree = before.and_then(|_| snapshot(&self.project));
        let changed = self.state.edited || before != tree.as_ref().map(|tree| &tree.stamp);
        (changed, tree)
    }

    /// `end_run`: the beta's `gate.mjs end`.
    pub fn end_run(&mut self) -> Outcome {
        if closing(&self.state) {
            return Outcome {
                allowed: true,
                events: vec![],
                message: "User decision recorded. Finish this reply without claiming verification."
                    .into(),
            };
        }
        let refuse = |reason: String| Outcome {
            allowed: false,
            events: vec![gate_event("end", "end_run", Decision::Refused, &reason)],
            message: reason,
        };
        if self.state.phase != RunPhase::Begun {
            return refuse("no run is open in this thread.".into());
        }
        if self.state.paused {
            return refuse("this run is paused, and a paused run stays open. Do not end it. A new session goes on with it by beginning its stage again.".into());
        }
        self.assess();
        if let Some(block) = &self.state.blocked {
            return Outcome {
                allowed: false,
                events: vec![gate_event(
                    "end",
                    "end_run",
                    Decision::Blocked,
                    &block.reason,
                )],
                message: format!(
                    "Blocked. {} Report the obstacle and stop this turn. Do not retry end_run or claim completion.",
                    block.reason
                ),
            };
        }
        if let Some(missing) = self.state.quality_issue.clone() {
            return refuse(missing);
        }
        self.state.ending = true;
        Outcome {
            allowed: true,
            events: vec![gate_event("end", "end_run", Decision::Allowed, "end noted")],
            message: "end noted.".into(),
        }
    }

    pub(super) fn finish(&mut self) -> Vec<ThreadEvent> {
        self.state.phase = RunPhase::Ended;
        self.state.quality_issue = None;
        self.state.ending = false;
        self.state.follow_ups = 0;
        self.state
            .run
            .clone()
            .map(|run| ThreadEvent::RunEnded { run })
            .into_iter()
            .collect()
    }

    /// An incomplete check may stop the turn, but cannot end the run.
    pub(super) fn assess(&mut self) -> bool {
        let mut blocked = None;
        let mut verified = false;
        self.state.quality_issue = self.missing(&mut blocked, &mut verified);
        if let Some(next) = &mut blocked
            && next.needs_review
            && let Some(previous) = &self.state.blocked
        {
            next.worker.clone_from(&previous.worker);
        }
        if let Some(next) = &mut blocked
            && next.needs_review
            && self.state.review_worker.is_some()
        {
            next.worker.clone_from(&self.state.review_worker);
        }
        self.state.blocked = blocked;
        if self.state.blocked.is_some() {
            self.state.ending = false;
            self.state.follow_ups = 0;
        }
        verified
    }

    pub(super) fn missing(
        &self,
        blocked: &mut Option<RunBlock>,
        verified: &mut bool,
    ) -> Option<String> {
        if closing(&self.state) || self.state.phase == RunPhase::Ended || self.state.paused {
            return None;
        }
        if self.state.review_requires_changes == Some(true) {
            if let Some(other) = review_scope::other_block(&self.project, &self.state) {
                let reason = other.reason.clone();
                *blocked = Some(other);
                return Some(reason);
            }
            let reason = "The reviewer requested corrections. Resolve all P1 and P2 findings and verify the updated changes.".to_owned();
            *blocked = Some(blocker(reason.clone(), true));
            return Some(reason);
        }
        let (changed, tree) = self.changes();
        let reported = self
            .state
            .run
            .as_ref()
            .is_some_and(|run| self.folder(run).join("evidence.json").exists());
        if !changed
            && (!reported || self.direct_delivery())
            && goal::Goal::read(&self.state).is_none()
            && (self.state.decisions.is_none() || self.state.phase == RunPhase::Open)
        {
            return None;
        }
        let Some(run) = self.state.run.as_deref() else {
            return Some(format!(
                "Code changed without a registered run. {HOW_TO_BEGIN} Keep the change and verify it."
            ));
        };
        let code = (changed && self.run_rules())
            .then(|| self.code_rule())
            .flatten();
        if code.is_some() && self.code_steps_missing() != ["a reviewer"] {
            return code;
        }
        match self.validate_report(run, tree) {
            Ok(Some(block)) => {
                let reason = block.reason.clone();
                *blocked = Some(block);
                Some(reason)
            }
            Ok(None) => {
                *verified = code.is_none();
                code
            }
            Err(_) if code.is_some() => code,
            Err(problem) if !changed => Some(format!(
                "The submitted evidence report needs attention. {problem} {}",
                self.how_to_report()
            )),
            Err(problem) => Some(format!(
                "This run changed files and has no current evidence report. {problem} {}",
                self.how_to_report()
            )),
        }
    }
}
