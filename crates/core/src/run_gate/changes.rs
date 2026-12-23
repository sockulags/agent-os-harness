//! Which files a run may change, and what a change to the code requires.

use super::*;

/// Plans and policy files: an edit there is not a change to the code.
pub(super) const PLAN_PATHS: [&str; 4] = ["intents", ".agent-os/work", "CLAUDE.md", "AGENTS.md"];
/// The cleanup tools a run that changed code reads before its report.
const CODE_TOOLS: [&str; 2] = ["tools/deslop.md", "tools/no-comments.md"];

const ORCHESTRATE_ONLY: &str = "You orchestrate in this thread (gate.orchestrateOnly): changes to the code go to a builder through delegate, with a brief that names the files and the check that decides done. Evidence and plans you may write yourself.";

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Place {
    Evidence,
    Plan,
    Code,
    Outside,
}

impl RunGate {
    pub(super) fn place(&self, path: &Path) -> Place {
        let target = real(&self.project.join(path));
        let Ok(relative) = target.strip_prefix(&self.project) else {
            return Place::Outside;
        };
        let under = |name: &str| relative.starts_with(Path::new(name));
        if under(evidence_dir(&self.project)) {
            Place::Evidence
        } else if PLAN_PATHS.iter().any(|name| under(name)) {
            Place::Plan
        } else {
            Place::Code
        }
    }

    /// Spec 40, the beta's code rule, for a run that changed code.
    pub(super) fn code_rule(&self) -> Option<String> {
        let missing = self.code_steps_missing();
        (!missing.is_empty()).then(|| format!(
            "This run changed code. Before the report it needs: {}. Read tools/deslop.md and tools/no-comments.md with read_playbook and apply them to the change, then record any pending independent review in the report. Harness can start the reviewer in a fresh session following tools/check.md.",
            missing.join(", ")
        ))
    }

    /// Spec 40: what a run that changed code still lacks before its report counts.
    pub(super) fn code_steps_missing(&self) -> Vec<&'static str> {
        let mut missing = Vec::new();
        for tool in CODE_TOOLS {
            if !self.state.read.iter().any(|read| read == tool) {
                missing.push(tool);
            }
        }
        if !self.state.reviewer_started {
            missing.push("a reviewer");
        }
        missing
    }

    pub fn check_change(&mut self, paths: &[PathBuf], subject: &str) -> Outcome {
        if self.config.work_skill.as_os_str().is_empty() {
            return Outcome {
                allowed: true,
                events: vec![],
                message: "Project permissions apply.".into(),
            };
        }
        let places: Vec<Place> = paths.iter().map(|path| self.place(path)).collect();
        let decide = |allowed: bool, reason: String| Outcome {
            events: vec![gate_event(
                "edit",
                subject,
                if allowed {
                    Decision::Allowed
                } else {
                    Decision::Refused
                },
                &reason,
            )],
            allowed,
            message: reason,
        };
        if closing(&self.state) {
            return decide(false, "The user stopped this work.".into());
        }
        if !places.is_empty() && places.iter().all(|place| *place == Place::Evidence) {
            return decide(true, "evidence may be written at any time".into());
        }
        if self.standalone_write(paths) {
            return decide(true, "standalone output outside version control".into());
        }
        if !self.run_rules() {
            if places.contains(&Place::Code) {
                self.state.edited = true;
                self.state.last_change_ms = Some(now_ms());
                self.state.ending = false;
            }
            return decide(true, "the thread's trust level allows changes".into());
        }
        if self.state.phase != RunPhase::Begun {
            return decide(
                false,
                format!("This run has not begun, so no file may change yet. {HOW_TO_BEGIN}"),
            );
        }
        if !places.is_empty() && places.iter().all(|place| *place != Place::Code) {
            return decide(true, "not a change to the code".into());
        }
        // A folder without Git has no builders (they work in worktrees), so the main agent
        // does the work itself there.
        if self.config.settings.orchestrate_only && self.project.join(".git").exists() {
            // Only reached at trust Ask me (spec 72).
            return decide(false, ORCHESTRATE_ONLY.into());
        }
        self.state.edited = true;
        self.state.last_change_ms = Some(now_ms());
        self.state.ending = false;
        decide(true, "the run has begun".into())
    }
}
