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
use harness_contracts::{
    Decision, GateSettings, LedgerEntry, RunBlock, RunPhase, RunState, TaskLink, ThreadEvent, Trust,
};
use regex::{Regex, RegexBuilder};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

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

const HOW_TO_BEGIN: &str = "Read the playbook with read_playbook. Call begin_stage with journey, stage, run (a short name) and check (the observable outcome). Add baseline, a path under the run's evidence folder, for a stage that needs one.";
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
    patterns: Vec<Regex>,
    state: RunState,
    queue_epoch: u64,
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
fn changed_files(project: &Path) -> Option<Vec<PathBuf>> {
    let mut args = vec![
        "status",
        "--porcelain=v1",
        "-z",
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
    Some(
        git(project, &args)?
            .split_terminator('\0')
            .filter(|line| line.len() > 3)
            .map(|line| project.join(&line[3..]))
            .collect(),
    )
}

/// One value for the commit and the changed files with their sizes and times. A different value
/// means the working tree changed. None outside a git repository.
pub fn tree_stamp(project: &Path) -> Option<String> {
    snapshot(project).map(|s| s.stamp)
}

pub(crate) fn review_stamp(project: &Path, last_change_ms: Option<u64>) -> Option<String> {
    tree_stamp(project).or_else(|| last_change_ms.map(|time| format!("edit-{time}")))
}

struct Snapshot {
    root: PathBuf,
    stamp: String,
    commit: Option<String>,
    newest: u64,
    deleted: bool,
}

fn snapshot(project: &Path) -> Option<Snapshot> {
    let root = git(project, &["rev-parse", "--show-toplevel"])?;
    let head = git(project, &["rev-parse", "HEAD"]);
    let commit = head.as_ref().map(|value| value.trim().to_owned());
    let top = PathBuf::from(root.trim_end_matches(['\r', '\n']));
    let files = changed_files(&top)?;
    let mut parts = vec![root, head.unwrap_or_else(|| "no commit".into())];
    let mut newest = 0;
    let mut deleted = false;
    for file in files {
        let meta = std::fs::metadata(&file).ok();
        let time = mtime_ms(&file).unwrap_or(0);
        if meta.is_none() {
            deleted = true;
            // The deleted path no longer has a timestamp. Check its nearest surviving directory.
            newest = newest.max(file.ancestors().skip(1).find_map(mtime_ms).unwrap_or(0));
        } else {
            newest = newest.max(time);
        }
        parts.push(format!(
            "{}:{}:{}",
            file.display(),
            meta.as_ref().map_or(0, std::fs::Metadata::len),
            time
        ));
    }
    Some(Snapshot {
        root: top,
        stamp: fnv(&parts),
        commit,
        newest,
        deleted,
    })
}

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
    let mut newest = tree.newest;
    if committed {
        // The reflog records local checkout time even for commits with old author dates.
        if let Some(log) = git(project, &["rev-parse", "--git-path", "logs/HEAD"])
            && let Some(time) = mtime_ms(&project.join(log.trim_end()))
        {
            newest = newest.max(time);
        }
    }
    let stamp = summary.lines().rev().find_map(|line| {
        line.strip_prefix("<!-- agent-os-evidence: ")?
            .strip_suffix(" -->")
    });
    // Older reports may contain only text. A bare timestamp cannot cover a commit or deletion.
    if let Some(stamp) = stamp {
        if stamp != beta_stamp(project, tree.commit.as_deref())? {
            return Err("The report describes a different Git commit or diff. Rerun the affected checks and rebuild it.".into());
        }
    } else if committed || tree.deleted {
        return Err("The report needs the beta's Git stamp after a commit or deletion. Build it with evidence-report.mjs.".into());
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
            queue_epoch: 0,
            awaiting_lucas: false,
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

    /// Ask me adds plan, orchestration and approval rules. Quality applies at every trust level.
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
        self.state.review_stamp = review_stamp(&self.project, self.state.last_change_ms);
        self.state.reviewer_started = true;
        self.state.reviewer_completed = None;
        self.state.review_worker = None;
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
        if let Some(check) = args.check.as_deref() {
            if check.trim().is_empty() {
                return Some("Give an observable acceptance check.".into());
            }
            if self
                .state
                .acceptance
                .as_deref()
                .is_some_and(|original| original != check.trim())
            {
                return Some(
                    "Keep the original acceptance check. Omit check on later stages.".into(),
                );
            }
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
            if state.paused {
                self.queue_epoch += 1;
            }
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

    /// Report freshness alone says nothing about a failed or missing check.
    fn validate_report(
        &self,
        run: &str,
        tree: Option<Snapshot>,
    ) -> Result<Option<RunBlock>, String> {
        let current_review = self
            .state
            .review_stamp
            .as_ref()
            .is_none_or(|stamp| match &tree {
                Some(tree) => &tree.stamp == stamp,
                None => self
                    .state
                    .last_change_ms
                    .is_some_and(|time| *stamp == format!("edit-{time}")),
            });
        let mut blocked = None;
        let folder = self.folder(run);
        let summary = crate::review::read_evidence(&self.project, run, "summary.md")?;
        let report = crate::review::read_evidence(&self.project, run, "evidence.json")?;
        let mut newest = self.state.last_change_ms.unwrap_or(0);
        if let Some(tree) = tree {
            newest = newest.max(check_snapshot(
                &tree,
                self.state.base_commit.as_deref(),
                &summary,
            )?);
        } else if self.state.opened_stamp.is_some() || self.state.begun_stamp.is_some() {
            return Err(
                "Cannot verify the original Git checkout. Restore access and rerun the checks."
                    .into(),
            );
        }
        let written = mtime_ms(&folder.join("summary.md")).ok_or("Missing summary.md.")?;
        let supplied = mtime_ms(&folder.join("evidence.json")).ok_or("Missing evidence.json.")?;
        if summary.trim().is_empty() || written < newest.max(supplied) {
            return Err("The summary is empty or older than the code or evidence.".into());
        }
        let data: Value = serde_json::from_str(&report)
            .map_err(|error| format!("Cannot read evidence.json: {error}"))?;
        let claims = data["claims"]
            .as_array()
            .filter(|claims| !claims.is_empty())
            .ok_or("Record at least one claim in evidence.json.")?;
        let present = |value: &Value| value.as_str().is_some_and(|text| !text.trim().is_empty());
        for (index, claim) in claims.iter().enumerate() {
            let number = index + 1;
            if let Some(block) = obstacle(claim, number) {
                if blocked.is_none() || !block.needs_review {
                    blocked = Some(block);
                }
            } else if claim["verdict"] != "VERIFIED" {
                return Err(format!(
                    "Claim {number} is not verified. Resolve the cause or report what blocked the check."
                ));
            }
            if !present(&claim["claim"]) || !present(&claim["check"]) {
                return Err(format!(
                    "Claim {number} needs the expected behavior and the check that ran."
                ));
            }
            for side in ["baseline", "treatment"] {
                let mut found = false;
                for kind in ["image", "text"] {
                    if let Some(path) = claim[side][kind].as_str() {
                        let file = folder.join(path);
                        let valid = Path::new(path)
                            .components()
                            .all(|part| matches!(part, Component::Normal(_)))
                            && real(&file).starts_with(real(&folder))
                            && std::fs::metadata(&file)
                                .is_ok_and(|info| info.is_file() && info.len() > 0)
                            && mtime_ms(&file).is_some_and(|time| {
                                time <= written && (side == "baseline" || time >= newest)
                            });
                        if !valid {
                            return Err(format!(
                                "Claim {number} needs a current, nonempty {side} artifact inside this run. Capture the treatment after the edit and before writing the summary."
                            ));
                        }
                        found = true;
                    }
                }
                if side == "treatment" && !found {
                    return Err(format!(
                        "Claim {number} needs treatment.text or treatment.image."
                    ));
                }
            }
        }
        if blocked.is_some() {
            return Ok(blocked);
        }
        let independent = claims.iter().any(review_claim)
            || self.run_rules()
            || self.state.stages.iter().any(|stage| {
                matches!(
                    stage.as_str(),
                    "initiative" | "multi-unit-plan" | "deliver-units"
                )
            });
        let review = &data["review"];
        if (independent || self.state.reviewer_started || review["mode"] == "independent")
            && (self.state.reviewer_completed != Some(true) || !current_review)
        {
            return Ok(Some(blocker("An independent reviewer must check the current changes before this run can finish.".into(), true)));
        }
        if !present(&review["result"]) {
            return Err("Record the risk checked and the finding in review.result.".into());
        }
        match review["mode"].as_str() {
            Some("independent") if self.state.reviewer_completed == Some(true) => Ok(None),
            Some("self") if !independent && !self.state.reviewer_started => Ok(None),
            Some("independent") | Some("self") => Err("Wait for a reviewer to return a report and record its finding with review.mode set to independent.".into()),
            _ => Err("Set review.mode to self or independent.".into()),
        }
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
            "Follow playbooks/evidence-and-pr.md (read it with read_playbook). The run's folder is {}. Then run: node \"{}\" \"{}\". For a check that cannot run, use INCONCLUSIVE with missing explaining the obstacle and treatment.text pointing to the evidence. For an independent review use requires set to independent_review. Report the obstacle and stop without claiming completion.",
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
    fn assess(&mut self) {
        let mut blocked = None;
        self.state.quality_issue = self.missing(&mut blocked);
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
    }

    fn missing(&self, blocked: &mut Option<RunBlock>) -> Option<String> {
        if self.state.phase == RunPhase::Ended || self.state.paused {
            return None;
        }
        if self.state.review_requires_changes == Some(true) {
            let reason = "The reviewer requested corrections. Resolve all P1 and P2 findings and verify the updated changes.".to_owned();
            *blocked = Some(blocker(reason.clone(), true));
            return Some(reason);
        }
        let (changed, tree) = self.changes();
        if !changed {
            return None;
        }
        let Some(run) = self.state.run.as_deref() else {
            return Some(format!(
                "Code changed without a registered run. {HOW_TO_BEGIN} Keep the change and verify it."
            ));
        };
        let code = self.run_rules().then(|| self.code_rule()).flatten();
        if code.is_some() && self.code_steps_missing() != ["a reviewer"] {
            return code;
        }
        match self.validate_report(run, tree) {
            Ok(Some(block)) => {
                let reason = block.reason.clone();
                *blocked = Some(block);
                Some(reason)
            }
            Ok(None) => code,
            Err(_) if code.is_some() => code,
            Err(problem) => Some(format!(
                "This run changed files and has no current evidence report. {problem} {}",
                self.how_to_report()
            )),
        }
    }

    /// Spec 22: called when the agent's turn ends.
    pub fn turn_ended(&mut self) -> (TurnCheck, Vec<ThreadEvent>) {
        self.check_turn(true)
    }

    fn check_turn(&mut self, can_finish: bool) -> (TurnCheck, Vec<ThreadEvent>) {
        // Spec 72: a turn that ended to wait for Lucas is not chased.
        if self.awaiting_lucas {
            self.state.follow_ups = 0;
            return (TurnCheck::Done, Vec::new());
        }
        self.assess();
        if let Some(block) = &self.state.blocked {
            let event = gate_event("turn-end", "turn end", Decision::Blocked, &block.reason);
            return (TurnCheck::Blocked(block.reason.clone()), vec![event]);
        }
        match self.state.quality_issue.clone() {
            None => {
                let begun = self.state.phase == RunPhase::Begun
                    && !self.state.paused
                    && (self.run_rules() || self.state.ending);
                let events = if begun && can_finish {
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

    /// `gate_status`: the run, its stages, and what the gate will refuse next and why.
    pub fn status(&self) -> String {
        let state = &self.state;
        let mut lines = Vec::new();
        if let Some(check) = &state.acceptance {
            lines.push(format!("Acceptance check: {check}"));
        }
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
                    "File changes are refused until the run has begun. {HOW_TO_BEGIN}"
                ));
                if !state.tasks {
                    lines.push(format!("begin_stage is refused for now: {TASK_LIST_FIRST}"));
                }
            }
            _ => match self.missing(&mut None) {
                Some(missing) => lines.push(format!("When the turn ends: {missing}")),
                None => lines.push("Nothing is missing for the turn to end.".into()),
            },
        }
        lines.push(match self.trust() {
            Trust::Ask => "Every command and edit waits for Lucas.".into(),
            Trust::Full => "Commands can run without a confirmation.".into(),
            Trust::Standard => format!(
                "Shell commands that match these patterns wait for Lucas's yes: {}.",
                self.patterns
                    .iter()
                    .map(Regex::as_str)
                    .collect::<Vec<_>>()
                    .join("  ")
            ),
        });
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
    pub plan_revision: Option<u64>,
}

/// Spec 71: the answer on a plan card that approves it.
pub const PLAN_RUN: &str = "Run it";
const PLAN_LATE: &str = "Lucas has not answered yet; the plan card stays open in the thread. End your turn now: his answer arrives as his next message, and \"Run it\" there approves the plan.";
#[derive(Clone, Copy)]
pub(crate) enum PlanApproval {
    NotRequired,
    Pending,
    Approved(u64),
}

impl PlanApproval {
    pub(crate) fn for_role(self, role: &str) -> Result<Option<u64>, &'static str> {
        match self {
            _ if role == "reader" => Ok(None),
            Self::NotRequired => Ok(None),
            Self::Pending => Err(PLAN_FIRST),
            Self::Approved(revision) => Ok(Some(revision)),
        }
    }
}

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
    queue: Arc<crate::queue::Queue>,
    queue_changed: tokio::sync::watch::Sender<()>,
    gate: Mutex<RunGate>,
    work_skill: PathBuf,
    record: Recorder,
    asker: Arc<dyn Asker>,
}

impl RunHub {
    pub fn new(gate: RunGate, record: Recorder, asker: Arc<dyn Asker>) -> Self {
        Self::with_queue(
            gate,
            record,
            asker,
            harness_contracts::WorkersSettings::default().max_parallel,
        )
    }

    pub(crate) fn with_queue(
        gate: RunGate,
        record: Recorder,
        asker: Arc<dyn Asker>,
        max_parallel: u32,
    ) -> Self {
        Self(Arc::new(HubInner {
            queue: Arc::new(crate::queue::Queue::new(max_parallel)),
            queue_changed: tokio::sync::watch::channel(()).0,
            work_skill: gate.config.work_skill.clone(),
            gate: Mutex::new(gate),
            record,
            asker,
        }))
    }

    pub fn work_queue(&self) -> Arc<crate::queue::Queue> {
        Arc::clone(&self.0.queue)
    }

    pub fn plan_revision(&self) -> u64 {
        self.0.lock().state.plan_revision
    }

    pub fn state(&self) -> RunState {
        self.0.lock().state().clone()
    }

    pub fn hold(&self, paused: bool) {
        let mut gate = self.0.lock();
        if paused {
            gate.queue_epoch += 1;
            self.0.queue_changed.send_replace(());
        }
        gate.state.user_paused = paused.then_some(true);
    }

    pub(crate) fn queue_changes(&self) -> tokio::sync::watch::Receiver<()> {
        self.0.queue_changed.subscribe()
    }

    pub(crate) fn queue_run(&self) -> Option<(String, u64)> {
        let gate = self.0.lock();
        let state = gate.state();
        if state.phase != RunPhase::Begun || state.paused || state.user_paused == Some(true) {
            return None;
        }
        Some((state.run.clone()?, gate.queue_epoch))
    }

    pub fn on_hold(&self) -> bool {
        self.0.lock().state.user_paused == Some(true)
    }

    /// Starts a fresh run after the last one ended, for Lucas's next piece of work.
    pub fn open_new_run(&self) -> Result<(), String> {
        let mut gate = self.0.lock();
        if gate.state.user_paused == Some(true) {
            return Err("The user paused this thread.".into());
        }
        let config = gate.config.clone();
        let next_epoch = gate.queue_epoch + 1;
        let next_plan = gate.state.plan_revision + 1;
        *gate = RunGate::open(config)?;
        gate.queue_epoch = next_epoch;
        gate.state.plan_revision = next_plan;
        self.0.queue_changed.send_replace(());
        Ok(())
    }

    /// `gate.reviewRounds`: automatic review fixes before the thread waits for Lucas.
    pub fn review_rounds(&self) -> u32 {
        self.0.lock().config.settings.review_rounds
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

    pub(crate) fn review_attempt(&self, result: Result<String, String>) {
        let mut gate = self.0.lock();
        gate.state.review_worker = result.as_ref().ok().cloned();
        if let Some(block) = &mut gate.state.blocked {
            match result {
                Ok(id) => {
                    block.worker = Some(id);
                    block.reason = "Review the findings before updating the evidence.".into();
                }
                Err(reason) => {
                    block.worker = None;
                    block.reason = reason;
                }
            }
            gate.state.quality_issue = Some(block.reason.clone());
        }
    }

    /// A delegation can fail, be cancelled, or finish without returning any observations.
    pub fn reviewer_completed(&self) {
        let mut gate = self.0.lock();
        gate.state.reviewer_started = true;
        gate.state.reviewer_completed = Some(true);
    }

    pub(crate) fn delivered_review(&self, id: &str) {
        self.0.lock().state.delivered_review = Some(id.to_owned());
    }

    pub(crate) fn record_review(&self, id: &str, report: &str) {
        let mut gate = self.0.lock();
        gate.state.reviewer_started = true;
        gate.state.review_worker = Some(id.to_owned());
        gate.state.reviewer_completed = Some(true);
        gate.state.review_requires_changes =
            Some(crate::review::action(report) == crate::review::ReviewAction::Fix);
    }

    pub(crate) fn sync_review(&self, workers: &crate::workers::Workers) {
        if !self.0.lock().state.reviewer_started {
            return;
        }
        let workers = workers.all();
        let reviewers = workers
            .iter()
            .filter(|w| w.role == harness_contracts::Role::Reviewer);
        let running = reviewers.clone().any(|w| !w.state.finished());
        if let Some(last) =
            reviewers.max_by_key(|w| w.id.trim_start_matches('w').parse::<u64>().unwrap_or(0))
        {
            if !running
                && last.state == harness_contracts::WorkerState::Done
                && let Some(report) = last.report.as_deref().filter(|s| !s.trim().is_empty())
            {
                self.record_review(&last.id, report);
            } else {
                let mut gate = self.0.lock();
                gate.state.review_worker = Some(last.id.clone());
                gate.state.reviewer_completed = Some(false);
            }
        }
    }

    /// Spec 71: why `delegate` of this role must wait for an approved plan, if it must.
    pub fn plan_refusal(&self, role: &str) -> Option<&'static str> {
        self.plan_approval().for_role(role).err()
    }

    pub(crate) fn plan_approval(&self) -> PlanApproval {
        let gate = self.0.lock();
        if !gate.run_rules() || !gate.config.settings.plan_first {
            PlanApproval::NotRequired
        } else if gate.state.plan_approved {
            PlanApproval::Approved(gate.state.plan_revision)
        } else {
            PlanApproval::Pending
        }
    }

    /// Spec 71: marks the plan approved, for a card answered after its tool call returned.
    /// Holds the gate weakly, since the cards it is handed to belong to the gate.
    pub(crate) fn plan_approver(&self) -> Arc<dyn Fn(u64) -> bool + Send + Sync> {
        let hub = Arc::downgrade(&self.0);
        Arc::new(move |revision| {
            hub.upgrade()
                .is_some_and(|hub| hub.lock().approve_plan(revision))
        })
    }

    /// Writes an event to the thread's ledger.
    pub fn record(&self, event: ThreadEvent) {
        (self.0.record)(event);
    }

    /// The agent sent its plan: that is the task list the beta asks for before a begin.
    pub fn plan_written(&self) -> u64 {
        let mut gate = self.0.lock();
        gate.task_list_written();
        gate.state.plan_revision
    }

    /// Spec 22, for the session loop. The events are recorded here.
    pub fn turn_ended(&self) -> TurnCheck {
        let (check, events) = self
            .0
            .queue
            .with_session_check(|ready| self.0.lock().check_turn(ready.is_ok()));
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

    fn replace_plan(
        &self,
        entries: Vec<String>,
        statuses: Vec<String>,
        links: Vec<TaskLink>,
        plan_revision: Option<u64>,
    ) {
        let revision = {
            let mut gate = self.lock();
            gate.task_list_written();
            plan_revision.unwrap_or(gate.state.plan_revision)
        };
        (self.record)(ThreadEvent::Plan {
            entries,
            statuses,
            plan_revision: Some(revision),
        });
        (self.record)(ThreadEvent::TaskLinks {
            links,
            plan_revision: Some(revision),
        });
    }

    fn record_all(&self, events: Vec<ThreadEvent>) {
        for event in events {
            (self.record)(event);
        }
    }

    fn change(&self, paths: &[PathBuf], subject: &str) -> GateDecision {
        let outcome = {
            let mut gate = self.lock();
            if gate.state.user_paused == Some(true) {
                return GateDecision::Refuse {
                    reason: "The user paused this thread.".into(),
                };
            }
            gate.check_change(paths, subject)
        };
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
            if gate.state.user_paused == Some(true) {
                return GateDecision::Refuse {
                    reason: "The user paused this thread.".into(),
                };
            }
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
                    if outcome.allowed {
                        hub.queue_changed.send_replace(());
                    }
                    hub.record_all(outcome.events);
                    if outcome.allowed {
                        ToolOutcome::ok(outcome.message)
                    } else {
                        ToolOutcome::refused(outcome.message)
                    }
                }
                "end_run" => {
                    let outcome = hub.queue.with_session_check(|ready| match ready {
                        Ok(()) => hub.lock().end_run(),
                        Err(reason) => Outcome {
                            allowed: false,
                            events: vec![gate_event("end", "end_run", Decision::Refused, &reason)],
                            message: reason,
                        },
                    });
                    if outcome.allowed {
                        hub.queue_changed.send_replace(());
                    }
                    hub.record_all(outcome.events);
                    if outcome.allowed {
                        ToolOutcome::ok(outcome.message)
                    } else {
                        ToolOutcome::refused(outcome.message)
                    }
                }
                "gate_status" => ToolOutcome::ok(hub.lock().status()),
                "write_task_list" => {
                    let links = match crate::graph::links(&arguments["items"]) {
                        Ok(links) => links,
                        Err(reason) => return ToolOutcome::refused(reason),
                    };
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
                        hub.replace_plan(entries, statuses, links, None);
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
                        ..Default::default()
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
                        // A previous approval never covers a replacement plan.
                        let revision = {
                            let mut gate = hub.lock();
                            gate.state.plan_revision += 1;
                            gate.state.plan_approved = false;
                            gate.state.plan_revision
                        };
                        // The plan is the task list too, so Lucas sees it beside the thread.
                        hub.replace_plan(
                            steps.clone(),
                            vec!["pending".to_owned(); steps.len()],
                            Vec::new(),
                            Some(revision),
                        );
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
                            plan_revision: Some(revision),
                            steps,
                        };
                        match tokio::time::timeout(wait, hub.asker.ask_card(card)).await {
                            Ok(answer)
                                if answer == PLAN_RUN && hub.lock().approve_plan(revision) =>
                            {
                                ToolOutcome::ok(
                                    "Lucas approved the plan. Go ahead with it, and keep the task list current.",
                                )
                            }
                            Ok(answer)
                                if answer.is_empty()
                                    || crate::session::dismissed(&answer)
                                    || answer == PLAN_RUN
                                    || answer == "Reject plan" =>
                            {
                                ToolOutcome::ok(
                                    "The plan was not approved. Hold the proposed work.",
                                )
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

    async fn either_pause_invalidates_queue_approval_even_after_resume() {
        let dir = tempfile::tempdir().unwrap();
        let (hub, _) = hub(dir.path());
        std::fs::write(
            dir.path().join("beta-work/playbooks/pause-safely.md"),
            "pause",
        )
        .unwrap();
        hub.set_trust(Trust::Full);
        let begin = json!({"journey":"something-new","stage":"feature","run":"q"});
        assert!(!hub.call("begin_stage", begin.clone()).await.is_error);
        let initial = hub.queue_run().unwrap();
        hub.hold(true);
        assert!(hub.queue_run().is_none());
        hub.hold(false);
        let resumed = hub.queue_run().unwrap();
        assert_ne!(initial, resumed);
        let paused = hub
            .call(
                "begin_stage",
                json!({"journey":"the-work-is-interrupted","stage":"pause-safely","run":"q"}),
            )
            .await;
        assert!(!paused.is_error, "{}", paused.text);
        assert!(hub.queue_run().is_none());
        assert!(!hub.call("begin_stage", begin).await.is_error);
        assert_ne!(resumed, hub.queue_run().unwrap());
    }

    #[tokio::test]
    async fn manual_hold_blocks_commands_edits_and_reopening_even_at_full_trust() {
        let dir = tempfile::tempdir().unwrap();
        let (hub, _) = hub(dir.path());
        hub.set_trust(Trust::Full);
        hub.hold(true);
        assert!(hub.open_new_run().is_err());
        assert!(matches!(
            hub.0.change(&[dir.path().join("a")], "edit"),
            GateDecision::Refuse { .. }
        ));
        assert!(matches!(
            hub.0.clone().command("echo hello".into()).await,
            GateDecision::Refuse { .. }
        ));
        let saved = serde_json::to_string(&hub.state()).unwrap();
        assert_eq!(
            serde_json::from_str::<RunState>(&saved)
                .unwrap()
                .user_paused,
            Some(true)
        );
        hub.hold(false);
        assert_eq!(
            hub.0.clone().command("echo hello".into()).await,
            GateDecision::Allow
        );
    }

    #[tokio::test]
    async fn graph_rejects_cycles_before_recording_a_plan() {
        let dir = tempfile::tempdir().unwrap();
        let (hub, events) = hub(dir.path());
        let cycle = json!({"items":[{"id":"a","text":"Build","dependsOn":["b"]},{"id":"b","text":"Check","dependsOn":["a"]}]});
        assert!(hub.call("write_task_list", cycle).await.is_error);
        let valid = json!({"items":[{"id":"a","text":"Build"},{"id":"b","text":"Check","dependsOn":["a"]}]});
        assert!(!hub.call("write_task_list", valid).await.is_error);
        assert!(
            events.lock().unwrap().iter().any(
                |event| matches!(event, ThreadEvent::Plan { entries, .. } if entries.len() == 2)
            )
        );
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

    #[test]
    fn replay_requires_matching_plan_card_and_saved_revision() {
        let saved = RunState {
            plan_approved: true,
            plan_revision: 1,
            ..Default::default()
        };
        let mut legacy = serde_json::to_value(&saved).unwrap();
        legacy.as_object_mut().unwrap().remove("planRevision");
        let mut legacy: RunState = serde_json::from_value(legacy).unwrap();
        RunGate::replay_plan(&mut legacy, &[]);
        assert!(!legacy.plan_approved);

        let entry = |seq, event| LedgerEntry {
            seq,
            at: String::new(),
            worker: None,
            event,
        };
        let plan = |revision| ThreadEvent::Plan {
            plan_revision: Some(revision),
            entries: vec!["Build".into()],
            statuses: vec![],
        };
        let mut events = vec![
            entry(1, plan(1)),
            entry(
                2,
                ThreadEvent::Card {
                    plan_revision: Some(1),
                    id: "first".into(),
                    question: "Build?".into(),
                    options: vec![PLAN_RUN.into()],
                    recommended: None,
                    steps: vec!["Build".into()],
                },
            ),
            entry(
                3,
                ThreadEvent::CardAnswer {
                    id: "first".into(),
                    answer: PLAN_RUN.into(),
                    auto: false,
                },
            ),
        ];
        let mut state = saved.clone();
        RunGate::replay_plan(&mut state, &events);
        assert!(state.plan_approved);
        events.push(entry(4, plan(2)));
        assert_eq!(RunGate::replay_plan(&mut state, &events), None);
        assert!(!state.plan_approved);
        assert_eq!(state.plan_revision, 2);
        let mut ahead = RunState {
            plan_revision: 3,
            ..saved
        };
        assert_eq!(RunGate::replay_plan(&mut ahead, &events), None);
        assert!(!ahead.plan_approved);
        assert_eq!(ahead.plan_revision, 3);
    }

    #[tokio::test]
    async fn stale_plan_answer_cannot_approve_a_replacement_while_waiting() {
        struct Questions(tokio::sync::mpsc::UnboundedSender<tokio::sync::oneshot::Sender<String>>);
        impl Asker for Questions {
            fn ask(&self, _: String, _: Vec<String>) -> AskFuture {
                let (send, receive) = tokio::sync::oneshot::channel();
                self.0.send(send).unwrap();
                Box::pin(async move { receive.await.unwrap() })
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let (send, mut questions) = tokio::sync::mpsc::unbounded_channel();
        let hub = RunHub::new(
            gate(dir.path()),
            Arc::new(|_| {}),
            Arc::new(Questions(send)),
        );
        let propose = || tokio::spawn(hub.call("propose_plan", json!({"steps":["Build"]})));
        let first = propose();
        let old = questions.recv().await.unwrap();
        let second = propose();
        let current = questions.recv().await.unwrap();
        old.send(PLAN_RUN.into()).unwrap();
        let reply = first.await.unwrap();
        assert!(!hub.state().plan_approved, "{}", reply.text);
        assert!(reply.text.contains("not approved"), "{}", reply.text);
        current.send(PLAN_RUN.into()).unwrap();
        assert!(second.await.unwrap().text.contains("Lucas approved"));
        assert!(hub.state().plan_approved);
    }

    #[tokio::test]
    async fn dismissal_does_not_count_as_a_plan_approval_while_the_tool_waits() {
        struct Close;
        impl Asker for Close {
            fn ask(&self, _: String, _: Vec<String>) -> AskFuture {
                Box::pin(async { crate::session::DISMISSED.to_owned() })
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let hub = RunHub::new(gate(dir.path()), Arc::new(|_| {}), Arc::new(Close));
        let reply = hub
            .call("propose_plan", json!({"steps": ["Change the form"]}))
            .await;
        assert!(reply.text.contains("not approved"), "{}", reply.text);
        assert!(!hub.state().plan_approved);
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
    fn a_commit_or_deletion_after_capture_invalidates_the_report_even_if_rewritten() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path();
        let commit = || {
            git(project, &["add", "-A"]).unwrap();
            git(
                project,
                &[
                    "-c",
                    "user.name=Harness",
                    "-c",
                    "user.email=harness@localhost",
                    "commit",
                    "-qm",
                    "snapshot",
                ],
            )
            .unwrap();
        };
        git(project, &["init", "-q"]).unwrap();
        std::fs::write(project.join(".gitignore"), "beta-work/\n").unwrap();
        let file = project.join("a file.txt");
        std::fs::write(&file, "first").unwrap();
        commit();
        let mut gate = gate(project);
        gate.set_trust(Trust::Standard);
        assert!(
            gate.begin_stage(BeginArgs {
                journey: Some("something-new".into()),
                stage: Some("feature".into()),
                run: Some("revision".into()),
                ..BeginArgs::default()
            })
            .allowed
        );
        let folder = gate.folder("revision");
        let output = folder.join("actual.txt");
        let summary = folder.join("summary.md");
        let capture = || {
            let head = git(project, &["rev-parse", "HEAD"]).unwrap();
            let stamp = beta_stamp(project, Some(head.trim())).unwrap();
            let data = json!({
                "claims": [{"claim": "updated", "check": "inspect file", "verdict": "VERIFIED",
                    "treatment":{"text":"actual.txt"}}],
                "review":{"mode":"self", "result":"checked neighboring files"}
            });
            std::fs::write(&output, "check result").unwrap();
            std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
            let text = format!("Result\r\n<!-- agent-os-evidence: {stamp} -->\r\n");
            std::fs::write(&summary, &text).unwrap();
            text
        };
        std::fs::write(&file, "second").unwrap();
        let before_commit = capture();
        assert!(gate.end_run().allowed);
        commit();
        std::fs::write(&summary, before_commit).unwrap();
        assert!(!gate.end_run().allowed);
        let before_delete = capture();
        assert!(before_delete.contains(" e3b0c44298fc -->"));
        assert!(gate.end_run().allowed);
        std::fs::remove_file(&file).unwrap();
        std::fs::write(&summary, before_delete).unwrap();
        assert!(!gate.end_run().allowed);
        std::fs::write(&summary, "A fresh timestamp alone").unwrap();
        assert!(!gate.end_run().allowed);
        capture();
        assert!(gate.end_run().allowed);
        std::fs::File::options()
            .write(true)
            .open(output)
            .unwrap()
            .set_modified(UNIX_EPOCH)
            .unwrap();
        assert!(!gate.end_run().allowed);
    }

    #[test]
    fn documented_obstacles_stop_follow_ups_but_never_approve_the_run() {
        let dir = tempfile::tempdir().unwrap();
        let mut gate = gate(dir.path());
        gate.set_trust(Trust::Full);
        assert!(
            gate.begin_stage(BeginArgs {
                journey: Some("something-new".into()),
                stage: Some("feature".into()),
                run: Some("blocked".into()),
                ..Default::default()
            })
            .allowed
        );
        gate.state.edited = true;
        let folder = gate.folder("blocked");
        let save = |verdict: &str, missing: &str, path: &str| {
            let data = json!({
                "claims":[{"claim":"Server responds","check":"health check","verdict":verdict,
                    "missing":missing,"treatment":{"text":path}}],
                "review":{"mode":"self","result":"checked the response"}
            });
            std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
            std::fs::write(folder.join("summary.md"), "Health check").unwrap();
        };
        std::fs::write(folder.join("result.txt"), "Test server offline").unwrap();
        save("INCONCLUSIVE", "Test server offline", "result.txt");
        assert!(!gate.end_run().allowed);
        let (check, events) = gate.turn_ended();
        assert!(matches!(check, TurnCheck::Blocked(_)));
        assert!(matches!(
            events.as_slice(),
            [ThreadEvent::Gate {
                decision: Decision::Blocked,
                ..
            }]
        ));
        assert!(!gate.state.blocked.as_ref().unwrap().needs_review);
        assert_eq!(gate.state.phase, RunPhase::Begun);
        assert_eq!(gate.state.follow_ups, 0);
        for (verdict, missing, path) in [
            ("INCONCLUSIVE", "", "result.txt"),
            ("NOT VERIFIED", "failed", "result.txt"),
            ("INCONCLUSIVE", "Test server offline", "absent.txt"),
        ] {
            save(verdict, missing, path);
            assert!(!gate.end_run().allowed);
            assert!(gate.state.blocked.is_none());
        }
        save("VERIFIED", "", "result.txt");
        assert!(gate.end_run().allowed);
        assert_eq!(gate.turn_ended().0, TurnCheck::Done);
        assert_eq!(gate.state.phase, RunPhase::Ended);
    }

    #[test]
    fn direct_changes_need_evidence_at_both_automatic_trust_levels() {
        for trust in [Trust::Standard, Trust::Full] {
            let dir = tempfile::tempdir().unwrap();
            let mut gate = gate(dir.path());
            gate.set_trust(trust);
            assert!(
                gate.check_change(&[dir.path().join("src.txt")], "edit")
                    .allowed
            );
            assert!(matches!(gate.turn_ended().0, TurnCheck::FollowUp(_)));
            let begin = |check: Option<&str>| BeginArgs {
                journey: Some("something-new".into()),
                stage: Some("feature".into()),
                run: Some("direct".into()),
                check: check.map(str::to_owned),
                ..BeginArgs::default()
            };
            assert!(
                gate.begin_stage(begin(Some("The saved address survives restart")))
                    .allowed
            );
            assert!(!gate.begin_stage(begin(Some("Different goal"))).allowed);
            assert!(gate.begin_stage(begin(None)).allowed);
            assert!(gate.status().contains("The saved address survives restart"));
            let folder = gate.folder("direct");
            let save = |verdict: &str, path: &str, mode: &str| {
                let data = json!({
                    "claims": [{"claim": "address survives", "check": "restart and read address",
                        "verdict": verdict, "treatment":{"text":path}}],
                    "review": {"mode":mode, "result":"read back the address after restarting"}
                });
                std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
                std::fs::write(folder.join("summary.md"), "Address was saved").unwrap();
            };
            std::fs::write(folder.join("summary.md"), "unsubstantiated").unwrap();
            assert!(!gate.end_run().allowed);
            std::fs::write(folder.join("output.txt"), "Street 1").unwrap();
            for verdict in ["INCONCLUSIVE", "NOT VERIFIED"] {
                save(verdict, "output.txt", "self");
                assert!(!gate.end_run().allowed);
            }
            save("VERIFIED", "missing.txt", "self");
            assert!(!gate.end_run().allowed);
            save("VERIFIED", "../direct/output.txt", "self");
            assert!(!gate.end_run().allowed);
            save("VERIFIED", "output.txt", "independent");
            assert!(!gate.end_run().allowed);
            save("VERIFIED", "output.txt", "self");
            assert!(gate.end_run().allowed);
            std::fs::File::options()
                .write(true)
                .open(folder.join("summary.md"))
                .unwrap()
                .set_modified(UNIX_EPOCH)
                .unwrap();
            assert!(matches!(gate.turn_ended().0, TurnCheck::FollowUp(_)));
            assert!(gate.state().quality_issue.is_some());
            save("VERIFIED", "output.txt", "self");
            gate.state.stages.push("deliver-units".into());
            assert!(!gate.end_run().allowed);
            gate.reviewer_started();
            save("VERIFIED", "output.txt", "independent");
            assert!(!gate.end_run().allowed);
            gate.state.reviewer_completed = Some(true);
            assert!(gate.end_run().allowed);
            assert_eq!(gate.turn_ended().0, TurnCheck::Done);
            assert_eq!(gate.state().phase, RunPhase::Ended);
            assert!(gate.state().quality_issue.is_none());
        }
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
            check: None,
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
