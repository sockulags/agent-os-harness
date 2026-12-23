//! The beta's journeys and stages, and `begin_stage`.

use super::*;

/// The beta's journeys and their stages, as `gate.mjs` lists them. The stage's playbook file is
/// read from the agent-os checkout, so only this table is copied.
const JOURNEYS: [(&str, &[&str]); 7] = [
    (
        "it-is-slow",
        &[
            "runtime-forensics",
            "trace-forensics",
            "perf-issue",
            "hillclimb",
        ],
    ),
    (
        "it-is-broken",
        &["runtime-forensics", "trace-forensics", "bug-fix"],
    ),
    ("something-new", &["investigation", "prototype", "feature"]),
    (
        "the-work-is-large",
        &["initiative", "multi-unit-plan", "deliver-units"],
    ),
    ("cleaner-code", &["refactoring", "visual-parity"]),
    (
        "the-work-is-interrupted",
        &["pause-safely", "session-pickup"],
    ),
    ("the-beta-changes", &["authoring-a-skill", "eval"]),
];
/// Stages that fit any journey.
const WAYS_TO_RUN: [&str; 6] = [
    "autonomous-run",
    "figure-it-out",
    "evidence-and-pr",
    "tend-pipeline",
    "land",
    "guide",
];
/// Stages where the state before the change is the proof.
const BASELINE_STAGES: [&str; 5] = [
    "bug-fix",
    "perf-issue",
    "hillclimb",
    "refactoring",
    "visual-parity",
];
const UNIT_STAGES: [&str; 1] = ["deliver-units"];
const INTERRUPTS: [&str; 2] = ["pause-safely", "session-pickup"];

pub(super) const HOW_TO_BEGIN: &str = "Read the playbook with read_playbook. Call begin_stage with journey, stage, run (a short name) and check (the observable outcome). Add baseline, a path under the run's evidence folder, for a stage that needs one.";
pub(super) const TASK_LIST_FIRST: &str = "The playbook steps are not in the task list yet. Copy them into your task list (your plan), with the playbook path as the first item, then call begin_stage again. Without a task tool of your own, use write_task_list.";

/// The arguments of `begin_stage`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct BeginArgs {
    pub journey: Option<String>,
    pub stage: Option<String>,
    pub run: Option<String>,
    pub baseline: Option<String>,
    pub check: Option<String>,
}

impl RunGate {
    fn baseline_problem(&self, stage: &str, run: &str, baseline: Option<&str>) -> Option<String> {
        if !BASELINE_STAGES.contains(&stage) {
            return None;
        }
        let wanted = self.folder(run).join("baseline");
        let Some(baseline) = baseline else {
            return Some(format!(
                "the stage \"{stage}\" needs a baseline. Save the state before the change in {} first: the failing reproduction, the first measurement, the pin, or the captures.",
                wanted.display()
            ));
        };
        let target = real(&self.project.join(baseline));
        if !target.exists() {
            return Some(format!(
                "baseline \"{baseline}\" does not exist. Capture it in {} first.",
                wanted.display()
            ));
        }
        if !target.starts_with(real(&self.folder(run))) {
            return Some(format!(
                "baseline \"{baseline}\" is not in the run's evidence folder. Move it to {} and name that path.",
                wanted.display()
            ));
        }
        let empty = if target.is_dir() {
            std::fs::read_dir(&target).map_or(true, |mut entries| entries.next().is_none())
        } else {
            std::fs::metadata(&target).map_or(true, |meta| meta.len() == 0)
        };
        empty.then(|| format!("baseline \"{baseline}\" is empty. Capture it first."))
    }

    /// What is wrong with a begin, or None. Same checks and order as the beta's `judge`.
    fn judge_begin(&self, args: &BeginArgs) -> Option<String> {
        if closing(&self.state) {
            return Some("The user stopped this work.".into());
        }
        let journeys = JOURNEYS
            .iter()
            .map(|(name, _)| *name)
            .collect::<Vec<_>>()
            .join(", ");
        let Some(journey) = args.journey.as_deref() else {
            return Some(format!(
                "begin_stage needs journey. The journeys are {journeys}, and none when no journey fits."
            ));
        };
        let stages = JOURNEYS
            .iter()
            .find(|(name, _)| *name == journey)
            .map(|(_, stages)| *stages);
        if journey != "none" && stages.is_none() {
            return Some(format!(
                "journey \"{journey}\" does not exist. The journeys are {journeys}, and none when no journey fits."
            ));
        }
        let Some(stage) = args.stage.as_deref() else {
            return Some("begin_stage needs stage, a playbook name.".into());
        };
        let plain = Path::new(stage)
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
        let playbook = self
            .config
            .work_skill
            .join("playbooks")
            .join(format!("{stage}.md"));
        if stage != "none" && (!plain || !playbook.is_file()) {
            return Some(format!(
                "stage \"{stage}\" has no playbook file. Use a playbook from playbooks/README.md, or stage none when none fits."
            ));
        }
        let fits = journey == "none"
            || stage == "none"
            || WAYS_TO_RUN.contains(&stage)
            || stages.is_some_and(|stages| stages.contains(&stage));
        if !fits {
            return Some(format!(
                "stage \"{stage}\" is not part of the journey \"{journey}\". Its stages are {}.",
                stages.unwrap_or_default().join(", ")
            ));
        }
        let Some(run) = args.run.as_deref().or(self.state.run.as_deref()) else {
            return Some(
                "begin_stage needs run, a short name, the first time. It names the evidence folder."
                    .into(),
            );
        };
        let valid = run
            .chars()
            .next()
            .is_some_and(|first| first.is_ascii_lowercase() || first.is_ascii_digit())
            && run
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
        if !valid {
            return Some(format!(
                "run name \"{run}\" must be lower case letters, digits, and hyphens."
            ));
        }
        if self
            .state
            .run
            .as_deref()
            .is_some_and(|active| active != run)
        {
            return Some(
                "Keep the current run name when changing stages. Check gate_status.".into(),
            );
        }
        if let Some(check) = args.check.as_deref()
            && let Some(reason) = goal::check_refusal(&self.state, check)
        {
            return Some(reason);
        }
        let leaving_units = self.state.run.as_deref() == Some(run)
            && self
                .state
                .stage
                .as_deref()
                .is_some_and(|current| UNIT_STAGES.contains(&current) && current != stage);
        let log = self.folder(run).join("run-log.md");
        if leaving_units && !log.is_file() {
            return Some(format!(
                "this run delivered units and has no run log. Write one row per unit in {} first: the unit, its branch or commit, its check result, and the reviewer's status.",
                log.display()
            ));
        }
        self.baseline_problem(stage, run, args.baseline.as_deref())
    }

    /// `begin_stage`: the beta's `gate.mjs begin`.
    pub fn begin_stage(&mut self, args: BeginArgs) -> Outcome {
        let subject = format!(
            "begin_stage {} {}",
            args.journey.as_deref().unwrap_or("?"),
            args.stage.as_deref().unwrap_or("?")
        );
        let refuse = |rule: &str, reason: String| Outcome {
            allowed: false,
            events: vec![gate_event(rule, &subject, Decision::Refused, &reason)],
            message: reason,
        };
        if let Some(problem) = self.judge_begin(&args) {
            return refuse(
                if problem.contains("baseline") {
                    "baseline"
                } else {
                    "begin"
                },
                problem,
            );
        }
        if self.run_rules() && !self.state.tasks {
            return refuse("task-list", TASK_LIST_FIRST.into());
        }
        let stamp = if self.state.phase == RunPhase::Open {
            tree_stamp(&self.project)
        } else {
            None
        };
        if self.run_rules()
            && self.state.phase == RunPhase::Open
            && stamp != self.state.opened_stamp
        {
            return refuse(
                "changed-before-begin",
                format!(
                    "A file changed before this run began. Undo that change, begin the run, then make the change again. {HOW_TO_BEGIN}"
                ),
            );
        }

        let run = args
            .run
            .clone()
            .or_else(|| self.state.run.clone())
            .unwrap_or_default();
        let journey = args.journey.clone().unwrap_or_default();
        let stage = args.stage.clone().unwrap_or_default();
        let folder = self.folder(&run);
        if let Err(error) = std::fs::create_dir_all(&folder) {
            return refuse(
                "begin",
                format!("could not make {}: {error}", folder.display()),
            );
        }
        let ignore = self.evidence().join(".gitignore");
        if !ignore.exists() {
            let _ = std::fs::write(&ignore, "*\n");
        }
        if self.state.phase == RunPhase::Open {
            // Auto may already have applied a worker diff or run a command before registration.
            if self.state.opened_stamp.is_some() && self.state.opened_stamp != stamp {
                self.state.edited = true;
            }
            self.state.begun_stamp = stamp;
        }
        let state = &mut self.state;
        if let Some(check) = args.check {
            state.acceptance = Some(check.trim().to_owned());
        }
        if state.stages.last() != Some(&stage) {
            state.stages.push(stage.clone());
        }
        let interrupts = INTERRUPTS.contains(&stage.as_str()) && state.journey.is_some();
        if interrupts {
            state.paused = stage == "pause-safely";
        } else {
            state.journey = Some(journey.clone());
            state.stage = Some(stage.clone());
            state.paused = false;
            if args.baseline.is_some() {
                state.baseline = args.baseline.clone();
            }
        }
        state.phase = RunPhase::Begun;
        state.run = Some(run.clone());
        state.ending = false;
        let message = format!(
            "stage begun. The stage is registered. The run's folder is {}.",
            folder.display()
        );
        Outcome {
            allowed: true,
            events: vec![
                gate_event("begin", &subject, Decision::Allowed, &message),
                ThreadEvent::StageBegun {
                    run,
                    journey,
                    stage,
                },
            ],
            message,
        }
    }
}
