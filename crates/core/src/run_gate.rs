//! The agent-os beta's run rules, enforced on what Harness sees over ACP and MCP.
//!
//! The beta enforces them with `gate.mjs` as a host hook. Harness has no host hook: it sees the
//! agent's permission requests and file writes as the ACP client, and gate commands arrive as MCP
//! tool calls. The wording of refusals follows the beta, with its shell commands replaced by the
//! tools that stand for them. Phase 1 has one working tree: the thread's project folder.

use std::future::Future;
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use harness_acp::schema as acp;
use harness_acp::{Gate, GateDecision, GateFuture, GateRequest};
use harness_contracts::{Decision, GateSettings, RunPhase, RunState, ThreadEvent, Trust};
use regex::{Regex, RegexBuilder};
use serde::Deserialize;
use serde_json::Value;

use crate::mcp::{self, ToolFuture, ToolHandler, ToolOutcome};

pub const EVIDENCE: &str = ".agent-os/evidence";
/// Plans and policy files: an edit there is not a change to the code.
const PLAN_PATHS: [&str; 4] = ["intents", ".agent-os/work", "CLAUDE.md", "AGENTS.md"];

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
/// The cleanup tools a run that changed code reads before its report.
const CODE_TOOLS: [&str; 2] = ["tools/deslop.md", "tools/no-comments.md"];
const INTERRUPTS: [&str; 2] = ["pause-safely", "session-pickup"];

const HOW_TO_BEGIN: &str = "Read the playbook file for the stage with read_playbook, then call begin_stage with journey, stage and run (a short name). Add baseline, a path under the run's evidence folder, for a stage that needs one.";
const ORCHESTRATE_ONLY: &str = "You orchestrate in this thread (gate.orchestrateOnly): changes to the code go to a builder through delegate, with a brief that names the files and the check that decides done. Evidence and plans you may write yourself.";
const LATE_ANSWER: &str = "Lucas has not answered yet; the card stays open in the thread. End your turn now without guessing: his answer arrives as his next message.";
const TASK_LIST_FIRST: &str = "The playbook steps are not in the task list yet. Copy them into your task list (your plan), with the playbook path as the first item, then call begin_stage again. Without a task tool of your own, use write_task_list.";

/// Where the gate's rules live and how they are tuned.
#[derive(Debug, Clone)]
pub struct RunConfig {
    /// The folder the thread works in. It is the working tree the gate watches.
    pub project: PathBuf,
    /// The beta's `skills/work/` folder.
    pub work_skill: PathBuf,
    pub settings: GateSettings,
    /// Spec 47: what waits for Lucas's yes.
    pub trust: Trust,
}

/// The arguments of `begin_stage`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct BeginArgs {
    pub journey: Option<String>,
    pub stage: Option<String>,
    pub run: Option<String>,
    pub baseline: Option<String>,
}

/// What a gate step decided, with the events that go to the thread's ledger.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outcome {
    pub allowed: bool,
    /// The answer for the agent: the refusal's reason, or what happened.
    pub message: String,
    pub events: Vec<ThreadEvent>,
}

/// What happens when the agent's turn ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TurnCheck {
    /// The rules are met; the turn ends.
    Done,
    /// Send the agent this prompt.
    FollowUp(String),
    /// The follow-ups ran out; the turn ends and Lucas sees what was missing.
    GiveUp(String),
}

pub struct RunGate {
    config: RunConfig,
    project: PathBuf,
    patterns: Vec<Regex>,
    state: RunState,
    /// Spec 72: the agent ended its turn to wait for Lucas's answer on a card; the turn's end
    /// sends no follow-up until his next message.
    awaiting_lucas: bool,
}

fn compile(settings: &GateSettings) -> Result<Vec<Regex>, String> {
    settings
        .confirm_patterns
        .iter()
        .map(|pattern| {
            RegexBuilder::new(pattern)
                .case_insensitive(true)
                .build()
                .map_err(|error| format!("gate.confirmPatterns has a bad pattern: {error}"))
        })
        .collect()
}

pub(crate) fn gate_event(
    rule: &str,
    subject: &str,
    decision: Decision,
    reason: &str,
) -> ThreadEvent {
    ThreadEvent::Gate {
        rule: rule.into(),
        subject: subject.into(),
        decision,
        reason: reason.into(),
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

fn mtime_ms(path: &Path) -> Option<u64> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    modified
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|since| since.as_millis() as u64)
}

/// The path with every existing part resolved, so links and `..` cannot hide where it points.
/// `..` is applied first, by name: a folder that does not exist yet cannot be resolved later.
pub(crate) fn real(path: &Path) -> PathBuf {
    let mut plain = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                plain.pop();
            }
            Component::CurDir => {}
            other => plain.push(other),
        }
    }
    let mut existing = plain;
    let mut rest = Vec::new();
    while !existing.exists() {
        match (existing.file_name(), existing.parent()) {
            (Some(name), Some(parent)) => {
                rest.push(name.to_owned());
                existing = parent.to_path_buf();
            }
            _ => break,
        }
    }
    let mut resolved = existing.canonicalize().unwrap_or(existing);
    for name in rest.into_iter().rev() {
        resolved.push(name);
    }
    resolved
}

/// FNV-1a: a stamp must stay the same across Harness versions, which std's hasher does not
/// promise.
pub(crate) fn fnv(parts: &[String]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for part in parts {
        for byte in part.bytes().chain(std::iter::once(0)) {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    }
    format!("{hash:016x}")
}

fn git(project: &Path, args: &[&str]) -> Option<String> {
    let output = harness_acp::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(project)
        .args(args)
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// The project's Harness settings: Harness and Lucas change them, not the work (spec 48).
pub const PROJECT_SETTINGS: &str = ".harness/settings.json";

/// Files that differ from HEAD in the working tree, leaving out evidence, plans and the
/// project's Harness settings.
fn changed_files(project: &Path) -> Vec<PathBuf> {
    let mut args = vec![
        "status",
        "--porcelain=v1",
        "-uall",
        "--no-renames",
        "--",
        ":(top)",
    ];
    let excludes: Vec<String> = [EVIDENCE, PROJECT_SETTINGS]
        .into_iter()
        .chain(PLAN_PATHS)
        .map(|name| format!(":(top,exclude){name}"))
        .collect();
    args.extend(excludes.iter().map(String::as_str));
    git(project, &args)
        .unwrap_or_default()
        .lines()
        .filter(|line| line.len() > 3)
        .map(|line| project.join(line[3..].trim_matches('"')))
        .collect()
}

/// One value for the commit and the changed files with their sizes and times. A different value
/// means the working tree changed. None outside a git repository.
pub fn tree_stamp(project: &Path) -> Option<String> {
    let head = git(project, &["rev-parse", "--show-toplevel"])?;
    let mut parts = vec![
        head,
        git(project, &["rev-parse", "HEAD"]).unwrap_or_else(|| "no commit".into()),
    ];
    for file in changed_files(project) {
        let meta = std::fs::metadata(&file).ok();
        parts.push(format!(
            "{}:{}:{}",
            file.display(),
            meta.as_ref().map_or(0, std::fs::Metadata::len),
            mtime_ms(&file).unwrap_or(0)
        ));
    }
    Some(fnv(&parts))
}

#[derive(Debug, PartialEq, Eq)]
enum Place {
    Evidence,
    Plan,
    Code,
    Outside,
}

impl RunGate {
    /// Opens a run for a new piece of work. Nothing may change until it has begun.
    pub fn open(config: RunConfig) -> Result<Self, String> {
        let mut gate = Self::resume(config, RunState::default())?;
        gate.state.opened_stamp = tree_stamp(&gate.project);
        Ok(gate)
    }

    /// Continues a run from its saved state.
    pub fn resume(config: RunConfig, state: RunState) -> Result<Self, String> {
        let patterns = compile(&config.settings)?;
        let project = real(&config.project);
        Ok(Self {
            config,
            project,
            patterns,
            state,
            awaiting_lucas: false,
        })
    }

    /// Spec 72: the beta's run rules hold only at trust Ask me. At Auto and Full the agent
    /// works without them: the trust level alone decides what waits for Lucas.
    pub fn run_rules(&self) -> bool {
        self.config.trust == Trust::Ask
    }

    /// Spec 72: the agent is told to end its turn and wait for Lucas's answer.
    pub fn awaiting_lucas(&mut self) {
        self.awaiting_lucas = true;
    }

    /// Lucas wrote: the next turn's end is checked again.
    pub fn lucas_wrote(&mut self) {
        self.awaiting_lucas = false;
    }

    pub fn state(&self) -> &RunState {
        &self.state
    }

    /// Spec 52: the gate's settings after a change; the run itself goes on.
    pub fn set_settings(&mut self, settings: GateSettings) -> Result<(), String> {
        self.patterns = compile(&settings)?;
        self.config.settings = settings;
        Ok(())
    }

    fn evidence(&self) -> PathBuf {
        self.project.join(EVIDENCE)
    }

    fn folder(&self, run: &str) -> PathBuf {
        self.evidence().join(run)
    }

    fn place(&self, path: &Path) -> Place {
        let target = real(&self.project.join(path));
        let Ok(relative) = target.strip_prefix(&self.project) else {
            return Place::Outside;
        };
        let under = |name: &str| relative.starts_with(Path::new(name));
        if under(EVIDENCE) {
            Place::Evidence
        } else if PLAN_PATHS.iter().any(|name| under(name)) {
            Place::Plan
        } else {
            Place::Code
        }
    }

    /// The agent wrote its task list.
    pub fn task_list_written(&mut self) {
        self.state.tasks = true;
    }

    /// A work skill file the agent read; the code rule looks for the cleanup tools.
    pub fn playbook_read(&mut self, path: &str) {
        let path = path.trim_start_matches("./").replace('\\', "/");
        if !self.state.read.contains(&path) {
            self.state.read.push(path);
        }
    }

    /// A reviewer worker started in this run.
    pub fn reviewer_started(&mut self) {
        self.state.reviewer_started = true;
    }

    /// Spec 71: Lucas approved the plan, or it was approved for him.
    pub fn plan_approved(&mut self) {
        self.state.plan_approved = true;
    }

    /// Spec 40, the beta's code rule, for a run that changed code.
    fn code_rule(&self, changed: bool) -> Option<String> {
        let missing = self.code_steps_missing();
        (changed && !missing.is_empty()).then(|| format!(
            "This run changed code. Before the report it needs: {}. Read tools/deslop.md and tools/no-comments.md with read_playbook and apply them to the change, then start a reviewer with delegate (role reviewer) following tools/check.md.",
            missing.join(", ")
        ))
    }

    /// Spec 40: what a run that changed code still lacks before its report counts.
    fn code_steps_missing(&self) -> Vec<&'static str> {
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

    /// Spec 19: a file edit, delete or move, by permission request or client write.
    pub fn check_change(&mut self, paths: &[PathBuf], subject: &str) -> Outcome {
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
        if !places.is_empty() && places.iter().all(|place| *place == Place::Evidence) {
            return decide(true, "evidence may be written at any time".into());
        }
        if !self.run_rules() {
            if places.contains(&Place::Code) {
                self.state.edited = true;
                self.state.last_change_ms = Some(now_ms());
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
        decide(true, "the run has begun".into())
    }

    pub fn trust(&self) -> Trust {
        self.config.trust
    }

    /// Spec 47: Lucas changed the thread's trust level; it holds from the next decision on.
    pub fn set_trust(&mut self, trust: Trust) {
        self.config.trust = trust;
    }

    /// Spec 23: the pattern a shell command matches, if it must wait for Lucas's yes.
    pub fn confirmation_for(&self, command: &str) -> Option<String> {
        self.patterns
            .iter()
            .find(|pattern| pattern.is_match(command))
            .map(|pattern| pattern.as_str().to_owned())
    }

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
        let stamp = tree_stamp(&self.project);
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
        if self.state.phase != RunPhase::Begun {
            self.state.begun_stamp = stamp;
        }
        let state = &mut self.state;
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
            "stage begun. Keep the task list current and continue. The run's folder is {}.",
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

    /// Changed files since the run began, and the newest change.
    fn changes(&self) -> (bool, u64) {
        let files = changed_files(&self.project);
        let tree_changed =
            self.state.begun_stamp.is_some() && tree_stamp(&self.project) != self.state.begun_stamp;
        let newest = files
            .iter()
            .filter_map(|file| mtime_ms(file))
            .chain(self.state.last_change_ms)
            .max()
            .unwrap_or(0);
        (self.state.edited || tree_changed, newest)
    }

    /// The run's evidence report was written after its last change.
    fn report_is_current(&self, newest: u64) -> bool {
        self.state
            .run
            .as_deref()
            .and_then(|run| mtime_ms(&self.folder(run).join("summary.md")))
            .is_some_and(|written| written >= newest)
    }

    fn how_to_report(&self) -> String {
        let folder = self
            .state
            .run
            .as_deref()
            .map_or_else(|| self.evidence().join("<run>"), |run| self.folder(run));
        let script = self
            .config
            .work_skill
            .join("..")
            .join("..")
            .join("scripts")
            .join("evidence-report.mjs");
        format!(
            "Follow playbooks/evidence-and-pr.md (read it with read_playbook). The run's folder is {}. Then run: node \"{}\" \"{}\". Give a claim the verdict INCONCLUSIVE when no check could run.",
            folder.display(),
            script.display(),
            folder.display()
        )
    }

    /// `end_run`: the beta's `gate.mjs end`.
    pub fn end_run(&mut self) -> Outcome {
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
        let (changed, newest) = self.changes();
        if !self.run_rules() {
            // Spec 72: without the run rules, a run ends when the agent says so.
        } else if let Some(missing) = self.code_rule(changed) {
            return refuse(missing);
        } else if changed && !self.report_is_current(newest) {
            return refuse(format!(
                "This run changed files and has no current evidence report. {}",
                self.how_to_report()
            ));
        }
        self.state.ending = true;
        Outcome {
            allowed: true,
            events: vec![gate_event("end", "end_run", Decision::Allowed, "end noted")],
            message: "end noted.".into(),
        }
    }

    fn finish(&mut self) -> Vec<ThreadEvent> {
        self.state.phase = RunPhase::Ended;
        self.state.ending = false;
        self.state.follow_ups = 0;
        self.state
            .run
            .clone()
            .map(|run| ThreadEvent::RunEnded { run })
            .into_iter()
            .collect()
    }

    /// What the turn's end still lacks, or None.
    fn missing(&self) -> Option<String> {
        if !self.run_rules() || self.state.phase != RunPhase::Begun || self.state.paused {
            return None;
        }
        let (changed, newest) = self.changes();
        if let Some(missing) = self.code_rule(changed) {
            return Some(missing);
        }
        if changed && !self.report_is_current(newest) {
            return Some(format!(
                "This run changed files and has no evidence report built from the code as it is now. {}",
                self.how_to_report()
            ));
        }
        None
    }

    /// Spec 22: called when the agent's turn ends.
    pub fn turn_ended(&mut self) -> (TurnCheck, Vec<ThreadEvent>) {
        // Spec 72: without the run rules a begun run stays open until end_run, so work that
        // spans several messages keeps its run and its builders' worktrees.
        if !self.run_rules() {
            let ending = self.state.phase == RunPhase::Begun && self.state.ending;
            let events = if ending { self.finish() } else { Vec::new() };
            self.state.follow_ups = 0;
            return (TurnCheck::Done, events);
        }
        // Spec 72: a turn that ended to wait for Lucas is not chased.
        if self.awaiting_lucas {
            self.state.follow_ups = 0;
            return (TurnCheck::Done, Vec::new());
        }
        match self.missing() {
            None => {
                let begun = self.state.phase == RunPhase::Begun && !self.state.paused;
                let events = if begun { self.finish() } else { Vec::new() };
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

    /// `gate_status`: the run, its stages, and what the gate will refuse next and why.
    pub fn status(&self) -> String {
        let state = &self.state;
        let mut lines = Vec::new();
        if !self.run_rules() {
            lines.push("The thread's trust level is Auto or Full: the gate requires no run steps. Answer questions and make small changes directly; begin_stage, the task list, the plan card and the evidence report are there when the work is large enough to need them.".into());
            lines.push("At Auto, shell commands that match gate.confirmPatterns (merge, force-push, publish, deploy, deleting data, sending messages) wait for Lucas's yes; at Full nothing waits.".into());
            return lines.join("\n");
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
            RunPhase::Open | RunPhase::Ended => {
                lines.push(format!(
                    "File changes are refused until the run has begun. {HOW_TO_BEGIN}"
                ));
                if !state.tasks {
                    lines.push(format!("begin_stage is refused for now: {TASK_LIST_FIRST}"));
                }
            }
            RunPhase::Begun => match self.missing() {
                Some(missing) => lines.push(format!("When the turn ends: {missing}")),
                None => lines.push("Nothing is missing for the turn to end.".into()),
            },
        }
        lines.push(format!(
            "Shell commands that match these patterns wait for Lucas's yes: {}.",
            self.patterns
                .iter()
                .map(Regex::as_str)
                .collect::<Vec<_>>()
                .join("  ")
        ));
        lines.join("\n")
    }
}

/// Shows Lucas a question on a card and waits for his answer.
pub trait Asker: Send + Sync {
    fn ask(&self, question: String, options: Vec<String>) -> AskFuture;

    /// Spec 71: a card with the agent's recommendation, or a plan's steps.
    fn ask_card(&self, card: CardRequest) -> AskFuture {
        self.ask(card.question, card.options)
    }
}

/// Spec 71: what a card shows besides its question and options.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CardRequest {
    pub question: String,
    pub options: Vec<String>,
    pub recommended: Option<String>,
    pub steps: Vec<String>,
}

/// Spec 71: the answer on a plan card that approves it.
pub const PLAN_RUN: &str = "Run it";
const PLAN_LATE: &str = "Lucas has not answered yet; the plan card stays open in the thread. End your turn now: his answer arrives as his next message, and \"Run it\" there approves the plan.";
const PLAN_FIRST: &str = "Propose your plan with propose_plan first: no worker other than a reader starts until Lucas approved it (gate.planFirst).";

pub type AskFuture = Pin<Box<dyn Future<Output = String> + Send>>;

/// Writes an event to the thread's ledger.
pub type Recorder = Arc<dyn Fn(ThreadEvent) + Send + Sync>;

const ALLOW: &str = "Allow";

/// One thread's gate, as both the ACP gate for its agent and the handler of its MCP tools.
/// Clones share the gate.
#[derive(Clone)]
pub struct RunHub(Arc<HubInner>);

struct HubInner {
    gate: Mutex<RunGate>,
    work_skill: PathBuf,
    record: Recorder,
    asker: Arc<dyn Asker>,
}

impl RunHub {
    pub fn new(gate: RunGate, record: Recorder, asker: Arc<dyn Asker>) -> Self {
        Self(Arc::new(HubInner {
            work_skill: gate.config.work_skill.clone(),
            gate: Mutex::new(gate),
            record,
            asker,
        }))
    }

    pub fn state(&self) -> RunState {
        self.0.lock().state().clone()
    }

    /// Starts a fresh run after the last one ended, for Lucas's next piece of work.
    pub fn open_new_run(&self) -> Result<(), String> {
        let mut gate = self.0.lock();
        let config = gate.config.clone();
        *gate = RunGate::open(config)?;
        Ok(())
    }

    /// Spec 52: the gate's settings after a change.
    pub fn set_settings(&self, settings: GateSettings) -> Result<(), String> {
        self.0.lock().set_settings(settings)
    }

    pub fn set_trust(&self, trust: Trust) {
        self.0.lock().set_trust(trust);
    }

    /// Spec 72: whether the beta's run rules hold in this thread now.
    pub fn run_rules(&self) -> bool {
        self.0.lock().run_rules()
    }

    /// Spec 72: Lucas's next message; the turn it starts is checked again.
    pub fn lucas_wrote(&self) {
        self.0.lock().lucas_wrote();
    }

    pub fn trust(&self) -> Trust {
        self.0.lock().trust()
    }

    /// A reviewer worker started; the code rule counts it.
    pub fn reviewer_started(&self) {
        self.0.lock().reviewer_started();
    }

    /// Spec 71: why `delegate` of this role must wait for an approved plan, if it must.
    pub fn plan_refusal(&self, role: &str) -> Option<&'static str> {
        let gate = self.0.lock();
        (gate.run_rules()
            && gate.config.settings.plan_first
            && !gate.state().plan_approved
            && role != "reader")
            .then_some(PLAN_FIRST)
    }

    /// Spec 71: marks the plan approved, for a card answered after its tool call returned.
    /// Holds the gate weakly, since the cards it is handed to belong to the gate.
    pub fn plan_approver(&self) -> Arc<dyn Fn() + Send + Sync> {
        let hub = Arc::downgrade(&self.0);
        Arc::new(move || {
            if let Some(hub) = hub.upgrade() {
                hub.lock().plan_approved();
            }
        })
    }

    /// Writes an event to the thread's ledger.
    pub fn record(&self, event: ThreadEvent) {
        (self.0.record)(event);
    }

    /// The agent sent its plan: that is the task list the beta asks for before a begin.
    pub fn plan_written(&self) {
        self.0.lock().task_list_written();
    }

    /// Spec 22, for the session loop. The events are recorded here.
    pub fn turn_ended(&self) -> TurnCheck {
        let (check, events) = self.0.lock().turn_ended();
        self.0.record_all(events);
        check
    }
}

impl HubInner {
    fn lock(&self) -> std::sync::MutexGuard<'_, RunGate> {
        self.gate
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn record_all(&self, events: Vec<ThreadEvent>) {
        for event in events {
            (self.record)(event);
        }
    }

    fn change(&self, paths: &[PathBuf], subject: &str) -> GateDecision {
        let outcome = self.lock().check_change(paths, subject);
        self.record_all(outcome.events);
        if outcome.allowed {
            GateDecision::Allow
        } else {
            GateDecision::Refuse {
                reason: outcome.message,
            }
        }
    }

    async fn command(self: Arc<Self>, command: String) -> GateDecision {
        let (trust, pattern) = {
            let gate = self.lock();
            (gate.trust(), gate.confirmation_for(&command))
        };
        let reason = match (trust, pattern) {
            (Trust::Full, _) | (Trust::Standard, None) => return GateDecision::Allow,
            (Trust::Standard, Some(pattern)) => format!("matches the pattern `{pattern}`"),
            (Trust::Ask, _) => "the thread's trust level asks before every command".to_owned(),
        };
        let question = format!("The agent wants to run `{command}`. Allow it?");
        self.confirm(command, question, reason).await
    }

    /// Spec 47: at trust level ask, a change the run rules allow still waits for Lucas.
    fn change_with_trust(self: Arc<Self>, paths: &[PathBuf], subject: String) -> GateFuture {
        let decision = self.change(paths, &subject);
        if decision != GateDecision::Allow || self.lock().trust() != Trust::Ask {
            return Box::pin(async move { decision });
        }
        let question = format!("The agent wants to change files: {subject}. Allow it?");
        let reason = "the thread's trust level asks before every change".to_owned();
        Box::pin(self.confirm(subject, question, reason))
    }

    async fn confirm(
        self: Arc<Self>,
        subject: String,
        question: String,
        reason: String,
    ) -> GateDecision {
        (self.record)(gate_event("confirm", &subject, Decision::Asked, &reason));
        let answer = self
            .asker
            .ask(question, vec![ALLOW.into(), "Refuse".into()])
            .await;
        if answer == ALLOW {
            (self.record)(gate_event(
                "confirm",
                &subject,
                Decision::Allowed,
                "Lucas said yes",
            ));
            GateDecision::Allow
        } else {
            let reason = "Lucas did not allow this. Do not do it another way; say what you wanted to do and why.".to_owned();
            (self.record)(gate_event("confirm", &subject, Decision::Refused, &reason));
            GateDecision::Refuse { reason }
        }
    }
}

/// The command a shell tool call runs, from its raw input or else its title.
pub(crate) fn command_of(fields: &acp::ToolCallUpdateFields) -> String {
    let raw = fields.raw_input.as_ref().map(|input| {
        let command = input.get("command").or_else(|| input.get("cmd"));
        match command {
            Some(Value::String(text)) => text.clone(),
            Some(Value::Array(parts)) => parts
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(" "),
            _ => String::new(),
        }
    });
    raw.filter(|text| !text.is_empty())
        .or_else(|| fields.title.clone())
        .unwrap_or_default()
}

impl Gate for RunHub {
    fn check(&self, _provider: &str, request: GateRequest) -> GateFuture {
        let hub = Arc::clone(&self.0);
        match request {
            GateRequest::ReadFile { .. } => Box::pin(async { GateDecision::Allow }),
            GateRequest::WriteFile { path, .. } => {
                let subject = format!("write {}", path.display());
                hub.change_with_trust(&[path], subject)
            }
            GateRequest::Permission(request) => {
                let fields = &request.tool_call.fields;
                let title = fields.title.clone().unwrap_or_default();
                match fields.kind {
                    Some(acp::ToolKind::Edit | acp::ToolKind::Delete | acp::ToolKind::Move) => {
                        let paths: Vec<PathBuf> = fields
                            .locations
                            .iter()
                            .flatten()
                            .map(|location| location.path.clone())
                            .collect();
                        hub.change_with_trust(&paths, title)
                    }
                    Some(acp::ToolKind::Execute) => {
                        let command = command_of(fields);
                        Box::pin(hub.command(command))
                    }
                    _ => Box::pin(async { GateDecision::Allow }),
                }
            }
        }
    }
}

impl ToolHandler for RunHub {
    fn call(&self, tool: &str, arguments: Value) -> ToolFuture {
        let hub = Arc::clone(&self.0);
        let tool = tool.to_owned();
        Box::pin(async move {
            let outcome = match tool.as_str() {
                "read_playbook" => {
                    let path = arguments["path"].as_str().unwrap_or_default();
                    match mcp::read_playbook(&hub.work_skill, path) {
                        Ok(text) => {
                            hub.lock().playbook_read(path);
                            ToolOutcome::ok(text)
                        }
                        Err(reason) => ToolOutcome::refused(reason),
                    }
                }
                "begin_stage" => {
                    let args: BeginArgs =
                        serde_json::from_value(arguments.clone()).unwrap_or_default();
                    let outcome = hub.lock().begin_stage(args);
                    hub.record_all(outcome.events);
                    if outcome.allowed {
                        ToolOutcome::ok(outcome.message)
                    } else {
                        ToolOutcome::refused(outcome.message)
                    }
                }
                "end_run" => {
                    let outcome = hub.lock().end_run();
                    hub.record_all(outcome.events);
                    if outcome.allowed {
                        ToolOutcome::ok(outcome.message)
                    } else {
                        ToolOutcome::refused(outcome.message)
                    }
                }
                "gate_status" => ToolOutcome::ok(hub.lock().status()),
                "write_task_list" => {
                    // Each item is a string, or {text, status} once steps get done.
                    let (entries, statuses): (Vec<String>, Vec<String>) = arguments["items"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|item| match item {
                            Value::String(text) => Some((text.clone(), "pending".to_owned())),
                            Value::Object(step) => Some((
                                step.get("text")?.as_str()?.to_owned(),
                                step.get("status")
                                    .and_then(Value::as_str)
                                    .unwrap_or("pending")
                                    .to_owned(),
                            )),
                            _ => None,
                        })
                        .unzip();
                    if entries.is_empty() {
                        ToolOutcome::refused("the task list has no items")
                    } else {
                        hub.lock().task_list_written();
                        (hub.record)(ThreadEvent::Plan { entries, statuses });
                        ToolOutcome::ok("task list written. Keep it current.")
                    }
                }
                "ask_user" => {
                    let question = arguments["question"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned();
                    let options: Vec<String> = arguments["options"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect();
                    // Only one of the options can be recommended.
                    let recommended = arguments["recommended"]
                        .as_str()
                        .filter(|choice| options.iter().any(|option| option == choice))
                        .map(str::to_owned);
                    let wait =
                        Duration::from_secs(hub.lock().config.settings.question_wait_seconds);
                    let card = CardRequest {
                        question,
                        options,
                        recommended,
                        steps: Vec::new(),
                    };
                    match tokio::time::timeout(wait, hub.asker.ask_card(card)).await {
                        Ok(answer) => ToolOutcome::ok(answer),
                        // The card stays open; Cards sends the late answer as Lucas's next message.
                        Err(_) => {
                            hub.lock().awaiting_lucas();
                            ToolOutcome::ok(LATE_ANSWER)
                        }
                    }
                }
                "propose_plan" => {
                    let summary = arguments["summary"]
                        .as_str()
                        .unwrap_or_default()
                        .trim()
                        .to_owned();
                    let steps: Vec<String> = arguments["steps"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|step| !step.is_empty())
                        .map(str::to_owned)
                        .collect();
                    if steps.is_empty() {
                        ToolOutcome::refused("the plan has no steps")
                    } else {
                        // The plan is the task list too, so Lucas sees it beside the thread.
                        hub.lock().task_list_written();
                        (hub.record)(ThreadEvent::Plan {
                            entries: steps.clone(),
                            statuses: vec!["pending".to_owned(); steps.len()],
                        });
                        let wait =
                            Duration::from_secs(hub.lock().config.settings.question_wait_seconds);
                        let card = CardRequest {
                            question: if summary.is_empty() {
                                "Plan".to_owned()
                            } else {
                                summary
                            },
                            options: vec![PLAN_RUN.to_owned()],
                            recommended: Some(PLAN_RUN.to_owned()),
                            steps,
                        };
                        match tokio::time::timeout(wait, hub.asker.ask_card(card)).await {
                            Ok(answer)
                                if answer == PLAN_RUN || answer == crate::session::DISMISSED =>
                            {
                                hub.lock().plan_approved();
                                ToolOutcome::ok(
                                    "Lucas approved the plan. Go ahead with it, and keep the task list current.",
                                )
                            }
                            Ok(answer) if answer.is_empty() => {
                                ToolOutcome::ok("The plan was not approved.")
                            }
                            Ok(answer) => ToolOutcome::ok(format!(
                                "Lucas wants the plan changed: {answer}\n\nRevise it and call propose_plan again."
                            )),
                            Err(_) => {
                                hub.lock().awaiting_lucas();
                                ToolOutcome::ok(PLAN_LATE)
                            }
                        }
                    }
                }
                other => ToolOutcome::refused(format!("no tool named `{other}`")),
            };
            (hub.record)(ThreadEvent::ToolUse {
                tool,
                arguments: arguments.to_string(),
                result: outcome.text.clone(),
            });
            outcome
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Lucas never answers.
    struct Silent;

    impl Asker for Silent {
        fn ask(&self, _question: String, _options: Vec<String>) -> AskFuture {
            Box::pin(std::future::pending())
        }
    }

    fn hub(project: &Path) -> (RunHub, Arc<Mutex<Vec<ThreadEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let ledger = Arc::clone(&events);
        let record: Recorder = Arc::new(move |event| ledger.lock().unwrap().push(event));
        (RunHub::new(gate(project), record, Arc::new(Silent)), events)
    }

    #[tokio::test]
    async fn harness_own_task_list_lets_a_run_begin_and_shows_in_the_thread() {
        let dir = tempfile::tempdir().unwrap();
        let (hub, events) = hub(dir.path());
        let begin = json!({"journey": "something-new", "stage": "feature", "run": "add-thing"});
        assert!(hub.call("begin_stage", begin.clone()).await.is_error);

        let items = json!({"items": ["playbooks/feature.md", "build it"]});
        assert!(!hub.call("write_task_list", items).await.is_error);
        let begun = hub.call("begin_stage", begin).await;
        assert!(!begun.is_error, "{}", begun.text);
        assert!(events.lock().unwrap().iter().any(|event| matches!(
            event,
            ThreadEvent::Plan { entries, .. } if entries.len() == 2
        )));
    }

    #[tokio::test]
    async fn an_unanswered_question_tells_the_agent_to_end_its_turn() {
        let dir = tempfile::tempdir().unwrap();
        let (hub, _) = hub(dir.path());
        hub.set_settings(GateSettings {
            question_wait_seconds: 0,
            ..GateSettings::default()
        })
        .unwrap();
        let reply = hub
            .call(
                "ask_user",
                json!({"question": "a or b?", "options": ["a", "b"]}),
            )
            .await;
        assert_eq!(reply.text, LATE_ANSWER);
    }

    #[tokio::test]
    async fn a_turn_that_waits_for_lucas_is_not_chased() {
        let dir = tempfile::tempdir().unwrap();
        let (hub, _) = hub(dir.path());
        hub.set_settings(GateSettings {
            question_wait_seconds: 0,
            ..GateSettings::default()
        })
        .unwrap();
        let items = json!({"items": ["playbooks/feature.md", "build it"]});
        hub.call("write_task_list", items).await;
        let begin = json!({"journey": "something-new", "stage": "feature", "run": "add-thing"});
        assert!(!hub.call("begin_stage", begin).await.is_error);
        let code = dir.path().join("src.txt");
        assert!(hub.0.lock().check_change(&[code], "write src.txt").allowed);

        hub.call(
            "ask_user",
            json!({"question": "a or b?", "options": ["a", "b"]}),
        )
        .await;
        assert_eq!(hub.turn_ended(), TurnCheck::Done);
        hub.lucas_wrote();
        assert!(matches!(hub.turn_ended(), TurnCheck::FollowUp(_)));
    }

    fn gate(project: &Path) -> RunGate {
        let work = project.join("beta-work");
        std::fs::create_dir_all(work.join("playbooks")).unwrap();
        std::fs::write(work.join("playbooks").join("feature.md"), "# feature").unwrap();
        RunGate::open(RunConfig {
            project: project.to_path_buf(),
            work_skill: work,
            settings: GateSettings::default(),
            trust: Trust::Ask,
        })
        .unwrap()
    }

    #[test]
    fn default_patterns_catch_merges_deploys_and_deletes_but_not_reads() {
        let dir = tempfile::tempdir().unwrap();
        let gate = gate(dir.path());
        for risky in [
            "git merge main",
            "gh pr merge 4 --squash",
            "git push --force origin main",
            "git push -f",
            "npm publish",
            "rm -rf build",
            "Remove-Item -Recurse dist",
            "psql -c 'DROP TABLE users'",
            "gh issue comment 3 -b hi",
            "curl -X POST https://example.test/hook",
            "cd app && npm publish",
            "pnpm test; pnpm run deploy",
            "bash -lc 'git push --force origin main'",
            "bash -lc git merge main",
            "pwsh -Command gh pr merge 4",
            "NPM_TOKEN=x npm publish",
            "git -C ../e-forms merge main",
            "gh release create v1.0.0",
            "vercel deploy --prod",
            "kubectl apply -f deploy.yaml",
            "mail -s hi lucas@example.test",
        ] {
            assert!(gate.confirmation_for(risky).is_some(), "{risky}");
        }
        // Rev 6: a risky word in an argument is not a risky command.
        for plain in [
            "git status",
            "git push origin agent/x",
            "cargo test",
            "rm notes.txt",
            "cargo build --release",
            "cargo test --release",
            "dotnet publish -c Release",
            "dotnet build -c Release",
            "git log --grep=release",
            "git log --oneline -- docs/releasing.md",
            "rg -n \"mail\" src",
            "grep -rn deploy docs",
            "sed -n 1,80p docs/releasing.md",
            "gh pr view 12",
            "gh api repos/o/r/pulls/12",
            "git merge-base main HEAD",
            "cat .github/workflows/release.yml",
        ] {
            assert!(gate.confirmation_for(plain).is_none(), "{plain}");
        }
    }

    #[test]
    fn a_bad_pattern_is_a_settings_error() {
        let dir = tempfile::tempdir().unwrap();
        let settings = GateSettings {
            confirm_patterns: vec!["(".into()],
            ..GateSettings::default()
        };
        let error = RunGate::open(RunConfig {
            project: dir.path().to_path_buf(),
            work_skill: dir.path().to_path_buf(),
            settings,
            trust: Default::default(),
        })
        .err()
        .unwrap();
        assert!(error.contains("gate.confirmPatterns"));
    }

    #[test]
    fn begin_checks_journey_stage_and_name_in_the_betas_order() {
        let dir = tempfile::tempdir().unwrap();
        let mut gate = gate(dir.path());
        gate.task_list_written();
        let begin = |journey: &str, stage: &str, run: &str| BeginArgs {
            journey: Some(journey.into()),
            stage: Some(stage.into()),
            run: Some(run.into()),
            baseline: None,
        };
        let refused = |outcome: Outcome| {
            assert!(!outcome.allowed);
            outcome.message
        };
        assert!(
            refused(gate.begin_stage(begin("nope", "feature", "a"))).contains("does not exist")
        );
        assert!(
            refused(gate.begin_stage(begin("something-new", "../feature", "a")))
                .contains("has no playbook file")
        );
        assert!(
            refused(gate.begin_stage(begin("it-is-broken", "feature", "a")))
                .contains("is not part of the journey")
        );
        assert!(
            refused(gate.begin_stage(begin("something-new", "feature", "Bad Name")))
                .contains("lower case")
        );
        assert!(gate.begin_stage(begin("none", "feature", "ok")).allowed);
    }

    #[test]
    fn places_split_evidence_plans_code_and_outside() {
        let dir = tempfile::tempdir().unwrap();
        let gate = gate(dir.path());
        assert_eq!(
            gate.place(Path::new(".agent-os/evidence/r/a.md")),
            Place::Evidence
        );
        assert_eq!(gate.place(Path::new("intents/x/plan.md")), Place::Plan);
        assert_eq!(gate.place(Path::new("CLAUDE.md")), Place::Plan);
        assert_eq!(gate.place(Path::new("src/main.rs")), Place::Code);
        assert_eq!(
            gate.place(Path::new(".agent-os/evidence/../../src/main.rs")),
            Place::Code
        );
        let outside = tempfile::tempdir().unwrap();
        assert_eq!(gate.place(&outside.path().join("x")), Place::Outside);
    }
}
