//! ACP permissions, plan approval and compatibility with recorded workflow state.

use std::future::Future;
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use harness_acp::schema as acp;
use harness_acp::{Gate, GateDecision, GateFuture, GateRequest};
use harness_contracts::{
    Decision, GateSettings, LedgerEntry, RunBlock, RunPhase, RunState, TaskLink, ThreadEvent, Trust,
};
use regex::{Regex, RegexBuilder};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::mcp::{self, ToolFuture, ToolHandler, ToolOutcome};

pub const EVIDENCE: &str = ".agent-os/evidence";

mod conversation;
use conversation::current_artifact;
mod decisions;
mod delivery;
mod reports;
pub(crate) use reports::evidence_dir;
pub(crate) mod goal;
mod review_scope;
mod status;
pub(crate) use decisions::closing;
pub(crate) use review_scope::ReviewScope;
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

const HOW_TO_BEGIN: &str = "Read the playbook with read_playbook. Call begin_stage with journey, stage, run (a short name) and check (the observable outcome). Add baseline, a path under the run's evidence folder, for a stage that needs one.";
const ORCHESTRATE_ONLY: &str = "You orchestrate in this thread (gate.orchestrateOnly): changes to the code go to a builder through delegate, with a brief that names the files and the check that decides done. Evidence and plans you may write yourself.";
const LATE_ANSWER: &str = "The user has not answered yet; the card stays open in the thread. End your turn now without guessing: the answer will arrive as the next message.";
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
    /// The Harness home folder, whose own files an agent never changes unasked.
    pub home: PathBuf,
}

/// The arguments of `begin_stage`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct BeginArgs {
    pub journey: Option<String>,
    pub stage: Option<String>,
    pub run: Option<String>,
    pub baseline: Option<String>,
    pub check: Option<String>,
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
    Blocked(String),
    /// The rules are met; the turn ends.
    Done,
    /// Send the agent this prompt.
    FollowUp(String),
    /// The follow-ups ran out; the turn ends and Lucas sees what was missing.
    GiveUp(String),
}

fn blocker(reason: String, needs_review: bool) -> RunBlock {
    RunBlock {
        refresh_review: None,
        reason,
        needs_review,
        worker: None,
        review_state: None,
        pull_request: None,
    }
}

pub(crate) fn review_claim(claim: &Value) -> bool {
    claim["requires"] == "independent_review"
        || claim["claim"].as_str().is_some_and(|text| {
            text.trim()
                .to_ascii_lowercase()
                .starts_with("independent review")
        })
}

fn obstacle(claim: &Value, number: usize) -> Option<RunBlock> {
    let reason = claim["missing"].as_str()?.trim();
    (claim["verdict"] == "INCONCLUSIVE" && !reason.is_empty())
        .then(|| blocker(format!("Claim {number}: {reason}"), review_claim(claim)))
}

// Old releases saved only the refusal. Recover a documented obstacle for
// display and retry, never as evidence of completion.
pub(crate) fn restore_block(project: &Path, state: &mut RunState) {
    if state.blocked.is_some() || state.phase != RunPhase::Begun {
        return;
    }
    let Some(issue) = &state.quality_issue else {
        return;
    };
    let Some((_, tail)) = issue.split_once("Claim ") else {
        return;
    };
    let Some((index, _)) = tail.split_once(" is not verified.") else {
        return;
    };
    let Some(i) = index.parse::<usize>().ok().and_then(|n| n.checked_sub(1)) else {
        return;
    };
    let Some(run) = &state.run else { return };
    let Ok(report) = crate::review::read_evidence(project, run, "evidence.json") else {
        return;
    };
    let Ok(data) = serde_json::from_str::<Value>(&report) else {
        return;
    };
    if let Some(block) = obstacle(&data["claims"][i], i + 1) {
        state.quality_issue = Some(block.reason.clone());
        state.blocked = Some(block);
    }
}

pub struct RunGate {
    config: RunConfig,
    project: PathBuf,
    patterns: Arc<[Regex]>,
    state: RunState,
    /// Spec 72: the agent ended its turn to wait for Lucas's answer on a card; the turn's end
    /// sends no follow-up until his next message.
    awaiting_lucas: bool,
    progress: conversation::Progress,
    delivery: delivery::Delivery,
}

mod commands;
mod own_files;
mod patterns;
mod shell;
pub(crate) use commands::{command_access, denied_category};
pub(crate) use patterns::compile;
pub(crate) use shell::Commands;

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

pub(crate) use snapshot::fnv;
use snapshot::{changed_files, mtime_ms, snapshot};

fn git(project: &Path, args: &[&str]) -> Option<String> {
    let output = crate::worktree::git_command()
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

/// One value for the commit and the changed files with their sizes and times. A different value
/// means the working tree changed. None outside a git repository.
pub fn tree_stamp(project: &Path) -> Option<String> {
    snapshot(project).map(|s| s.stamp)
}

struct Snapshot {
    root: PathBuf,
    stamp: String,
    commit: Option<String>,
    newest: u64,
    deleted: bool,
}

mod snapshot;

/// Match the beta's evidence-report.mjs: HEAD and the first 12 hex digits of SHA256
/// over the working diff followed by untracked names. File times also cover untracked edits.
fn beta_stamp(project: &Path, commit: Option<&str>) -> Result<String, String> {
    let mut digest = Sha256::new();
    if commit.is_some() {
        let diff = git(project, &["diff", "--no-ext-diff", "--no-textconv", "HEAD"])
            .ok_or("Could not read the Git diff for verification.")?;
        digest.update(diff.as_bytes());
    }
    let untracked = git(project, &["ls-files", "--others", "--exclude-standard"])
        .ok_or("Could not list untracked files for verification.")?;
    digest.update(untracked.as_bytes());
    let hash = digest.finalize();
    let prefix = u64::from_be_bytes(hash[..8].try_into().expect("SHA256 has 32 bytes")) >> 16;
    Ok(format!("{} {prefix:012x}", commit.unwrap_or("no commit")))
}

fn check_snapshot(tree: &Snapshot, base: Option<&str>, summary: &str) -> Result<u64, String> {
    let project = &tree.root;
    let committed = tree.commit.as_deref() != base;
    let newest = tree.latest_change()?;
    let stamp = summary.lines().rev().find_map(|line| {
        line.strip_prefix("<!-- agent-os-evidence: ")?
            .strip_suffix(" -->")
    });
    // Older reports may contain only text. A bare timestamp cannot cover a commit or deletion.
    if let Some(stamp) = stamp {
        if stamp != beta_stamp(project, tree.commit.as_deref())? {
            return Err("The report describes a different Git commit or diff. Rerun the affected checks and rebuild it.".into());
        }
    } else if committed || tree.deleted || evidence_dir(project) != EVIDENCE {
        return Err("The report needs the beta's Git stamp for a linked checkout, commit or deletion. Build it with evidence-report.mjs.".into());
    }
    Ok(newest)
}

#[derive(Debug, PartialEq, Eq)]
enum Place {
    Evidence,
    Plan,
    Code,
    Outside,
}

pub(crate) struct PlanReplay<'a> {
    tasks: &'a [String],
    statuses: &'a [String],
    revision: u64,
    pub(crate) pending: Option<&'a str>,
    approved: bool,
}

impl<'a> PlanReplay<'a> {
    pub(crate) fn read(entries: &'a [LedgerEntry], saved_revision: u64) -> Self {
        let mut revision = 0;
        let mut tasks: &[String] = &[];
        let mut statuses: &[String] = &[];
        let mut pending = None;
        let mut approved = false;
        for entry in entries.iter().filter(|entry| entry.worker.is_none()) {
            match &entry.event {
                ThreadEvent::Plan {
                    plan_revision,
                    entries,
                    statuses: progress,
                } => {
                    let next = plan_revision.unwrap_or(revision);
                    if next < revision {
                        continue;
                    }
                    if next > revision {
                        revision = next;
                        pending = None;
                        approved = false;
                    }
                    if next >= saved_revision {
                        tasks = entries;
                        statuses = progress;
                    }
                }
                ThreadEvent::UserMessage { .. }
                    if !tasks.is_empty()
                        && statuses.len() >= tasks.len()
                        && statuses[..tasks.len()]
                            .iter()
                            .all(|status| status == "completed") =>
                {
                    tasks = &[];
                    statuses = &[];
                }
                ThreadEvent::Card {
                    id,
                    plan_revision,
                    steps,
                    ..
                } if !steps.is_empty() => {
                    pending =
                        (revision != 0 && *plan_revision == Some(revision)).then_some(id.as_str());
                    approved = false;
                }
                ThreadEvent::CardAnswer { id, answer, auto } if pending == Some(id.as_str()) => {
                    approved = !auto && answer == PLAN_RUN;
                    pending = None;
                }
                _ => {}
            }
        }
        Self {
            tasks,
            statuses,
            revision: saved_revision.max(revision),
            pending: pending.filter(|_| revision >= saved_revision),
            approved: approved && revision == saved_revision,
        }
    }

    pub(crate) fn steps(&self) -> impl Iterator<Item = (&str, &str)> {
        self.tasks.iter().enumerate().map(|(index, task)| {
            let status = self.statuses.get(index).map_or("pending", String::as_str);
            (task.as_str(), status)
        })
    }
}

impl RunGate {
    /// Opens a run for a new piece of work. Nothing may change until it has begun.
    pub fn open(config: RunConfig) -> Result<Self, String> {
        let mut gate = Self::resume(config, RunState::default())?;
        if let Some(tree) = snapshot(&gate.project) {
            gate.state.opened_stamp = Some(tree.stamp);
            gate.state.base_commit = tree.commit;
        }
        Ok(gate)
    }

    /// Continues a run from its saved state.
    pub fn resume(config: RunConfig, mut state: RunState) -> Result<Self, String> {
        let patterns = compile(&config.settings)?;
        let project = real(&config.project);
        restore_block(&project, &mut state);
        Ok(Self {
            config,
            project,
            patterns,
            state,
            awaiting_lucas: false,
            progress: Default::default(),
            delivery: Default::default(),
        })
    }

    pub(crate) fn restore_plan<'a>(&mut self, entries: &'a [LedgerEntry]) -> Option<&'a str> {
        Self::replay_plan(&mut self.state, entries)
    }

    pub(crate) fn replay_plan<'a>(
        state: &mut RunState,
        entries: &'a [LedgerEntry],
    ) -> Option<&'a str> {
        let plan = PlanReplay::read(entries, state.plan_revision);
        state.plan_approved &= plan.approved;
        state.plan_revision = plan.revision;
        plan.pending
    }

    pub fn run_rules(&self) -> bool {
        !self.config.work_skill.as_os_str().is_empty() && self.config.trust == Trust::Ask
    }

    /// Spec 72: the agent is told to end its turn and wait for Lucas's answer.
    pub fn awaiting_lucas(&mut self) {
        self.awaiting_lucas = true;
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
        self.project.join(evidence_dir(&self.project))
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
        if under(evidence_dir(&self.project)) {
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

    /// Lucas explicitly approved this plan.
    fn approve_plan(&mut self, revision: u64) -> bool {
        if self.state.plan_revision != revision {
            return false;
        }
        self.state.plan_approved = true;
        true
    }

    /// Spec 40, the beta's code rule, for a run that changed code.
    fn code_rule(&self) -> Option<String> {
        let missing = self.code_steps_missing();
        (!missing.is_empty()).then(|| format!(
            "This run changed code. Before the report it needs: {}. Read tools/deslop.md and tools/no-comments.md with read_playbook and apply them to the change, then record any pending independent review in the report. Harness can start the reviewer in a fresh session following tools/check.md.",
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

    pub fn trust(&self) -> Trust {
        self.config.trust
    }

    /// Spec 47: Lucas changed the thread's trust level; it holds from the next decision on.
    pub fn set_trust(&mut self, trust: Trust) {
        self.config.trust = trust;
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

    /// Catch shell and worker edits even if the agent registered its stage late.
    fn changes(&self) -> (bool, Option<Snapshot>) {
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

    fn finish(&mut self) -> Vec<ThreadEvent> {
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
    fn assess(&mut self) -> bool {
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

    fn missing(&self, blocked: &mut Option<RunBlock>, verified: &mut bool) -> Option<String> {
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

mod hub;

use hub::*;
pub use hub::{AskFuture, Asker, CardRequest, PLAN_RUN, Recorder, RunHub};
mod permission;
pub(crate) use permission::command_of;

#[cfg(test)]
mod tests;
