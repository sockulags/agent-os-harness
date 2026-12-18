use super::*;

impl RunHub {
    /// Slash commands and read_playbook must use the same checkout even after a fetch.
    pub(crate) fn work_skill(&self) -> &Path {
        &self.0.work_skill
    }
}

impl RunGate {
    pub(super) fn decision_status(&self) -> Vec<String> {
        let state = &self.state;
        let mut lines = Vec::new();
        if let Some(decisions) = &state.decisions {
            lines.push(format!("Decision revision: {}", decisions.len()));
            for entry in decisions {
                lines.push(format!("User {:?}: {}", entry.action, entry.instruction));
            }
            if closing(state) {
                lines.push(
                    "Stopped by user. Preserve all incomplete verdicts. Do not claim verification."
                        .into(),
                );
            } else {
                lines.push("Use the current decisionRevision and acceptance in evidence.json. Recheck the revised task.".into());
            }
        }
        if let Some(check) = &state.acceptance {
            lines.push(format!("Acceptance check: {check}"));
        }
        if let Some(goal) = goal::Goal::read(state) {
            lines.push("Use each criterion verbatim as a claim in evidence.json.".into());
            for criterion in goal.criteria {
                lines.push(format!("Criterion: {criterion}"));
            }
        }
        lines
    }

    pub fn status(&self) -> String {
        let state = &self.state;
        let mut lines = self.decision_status();
        if !self.run_rules() {
            lines.push("Direct edits need no plan approval. Code changes require verified evidence and review. Use end_run when finished.".into());
        }
        match (&state.phase, &state.run) {
            (RunPhase::Begun, Some(run)) => lines.push(format!(
                "Run {run}: journey {}, stage {}{}. Stages so far: {}.",
                state.journey.as_deref().unwrap_or("none"),
                state.stage.as_deref().unwrap_or("none"),
                if state.paused { ", paused" } else { "" },
                state.stages.join(", ")
            )),
            (RunPhase::Ended, Some(run)) => lines.push(format!("Run {run} has ended.")),
            _ => lines.push("A run is open and has not begun.".into()),
        }
        match state.phase {
            RunPhase::Open | RunPhase::Ended if self.run_rules() => {
                lines.push(format!(
                    "Project changes require a run. Standalone HTML can use show_html directly. {HOW_TO_BEGIN}"
                ));
                if !state.tasks {
                    lines.push(format!("begin_stage is refused for now: {TASK_LIST_FIRST}"));
                }
            }
            _ => match self.missing(&mut None, &mut false) {
                Some(missing) => lines.push(format!("When the turn ends: {missing}")),
                None => lines.push("Nothing is missing for the turn to end.".into()),
            },
        }
        lines.push(match self.trust() {
            Trust::Ask => "Every permitted command and edit waits for approval.".into(),
            Trust::Full => "Commands skip confirmation. Explicit denials still apply.".into(),
            Trust::Standard => "Auto follows Settings → Permissions and any custom confirmation patterns. Deny takes priority over Ask, then Allow.".into(),
        });
        if !self.config.settings.permissions.is_empty() {
            lines.push(format!(
                "Command overrides {}",
                serde_json::to_string(&self.config.settings.permissions)
                    .expect("serializable permissions")
            ));
        }
        lines.join("\n")
    }
}
