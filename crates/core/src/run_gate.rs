//! ACP permissions, plan approval and compatibility with recorded workflow state.

use std::future::Future;
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};

use harness_acp::schema as acp;
use harness_acp::{Gate, GateDecision, GateFuture, GateRequest};
use harness_contracts::{
    Approval, Decision, GateSettings, LedgerEntry, RunBlock, RunPhase, RunState, TaskLink,
    ThreadEvent, Trust,
};
use regex::{Regex, RegexBuilder};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::clock::now_millis as now_ms;
use crate::mcp::{self, ToolFuture, ToolHandler, ToolOutcome};

pub const EVIDENCE: &str = ".agent-os/evidence";

mod approval;
mod blocks;
use blocks::{blocker, obstacle};
pub(crate) use blocks::{restore_block, review_claim};
mod changes;
use changes::PLAN_PATHS;
mod conversation;
use conversation::current_artifact;
mod decisions;
mod delivery;
mod ending;
mod plan;
pub(crate) use plan::PlanReplay;
mod reports;
pub(crate) use reports::evidence_dir;
pub(crate) mod goal;
mod review_scope;
mod stages;
pub use stages::BeginArgs;
use stages::{HOW_TO_BEGIN, TASK_LIST_FIRST};
mod status;
pub(crate) use decisions::closing;
pub(crate) use review_scope::ReviewScope;

const LATE_ANSWER: &str = "The user has not answered yet and may answer later; the card stays open in the thread. Do not guess the answer. Finish the work that does not depend on it, then end your turn: the answer will arrive as a message.";

/// Where the gate's rules live and how they are tuned.
#[derive(Debug, Clone)]
pub struct RunConfig {
    /// The folder the thread works in. It is the working tree the gate watches.
    pub project: PathBuf,
    /// The beta's `skills/work/` folder.
    pub work_skill: PathBuf,
    pub settings: GateSettings,
    /// Spec 47: what waits for the user's yes.
    pub trust: Trust,
    /// The Harness home folder, whose own files an agent never changes unasked.
    pub home: PathBuf,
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
    /// The follow-ups ran out; the turn ends and the user sees what was missing.
    GiveUp(String),
}

pub struct RunGate {
    config: RunConfig,
    project: PathBuf,
    patterns: Arc<[Regex]>,
    state: RunState,
    /// Spec 72: the agent ended its turn to wait for the user's answer on a card; the turn's end
    /// sends no follow-up until their next message.
    awaiting_user: bool,
    progress: conversation::Progress,
    delivery: delivery::Delivery,
    /// Writes the user has already said yes to.
    granted: Vec<granted::Granted>,
    /// In a project's chat, the project's own folder.
    chat_files: Option<PathBuf>,
}

mod commands;
mod granted;
mod overwrites;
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

/// The project's Harness settings: Harness and the user change them, not the work (spec 48).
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

pub(crate) fn report_stamp(summary: &str) -> Option<&str> {
    summary.lines().rev().find_map(|line| {
        line.strip_prefix("<!-- agent-os-evidence: ")?
            .strip_suffix(" -->")
    })
}

fn check_snapshot(tree: &Snapshot, base: Option<&str>, summary: &str) -> Result<u64, String> {
    let project = &tree.root;
    let committed = tree.commit.as_deref() != base;
    let newest = tree.latest_change()?;
    let stamp = report_stamp(summary);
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
            awaiting_user: false,
            progress: Default::default(),
            delivery: Default::default(),
            granted: Vec::new(),
            chat_files: None,
        })
    }

    pub fn run_rules(&self) -> bool {
        !self.config.work_skill.as_os_str().is_empty() && self.config.trust == Trust::Ask
    }

    /// Spec 72: the agent is told to end its turn and wait for the user's answer.
    pub fn awaiting_user(&mut self) {
        self.awaiting_user = true;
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

    /// The user explicitly approved this plan.
    fn approve_plan(&mut self, revision: u64) -> bool {
        if self.state.plan_revision != revision {
            return false;
        }
        self.state.plan_approved = true;
        true
    }

    pub fn trust(&self) -> Trust {
        self.config.trust
    }

    /// Spec 47: the user changed the thread's trust level; it holds from the next decision on.
    pub fn set_trust(&mut self, trust: Trust) {
        self.config.trust = trust;
        self.granted.clear();
    }
}

mod hub;

use hub::*;
mod asking;
pub use hub::{AskFuture, Asker, CardRequest, PLAN_RUN, Recorder, RunHub};
mod permission;
pub(crate) use permission::{command_of, paths_of};

#[cfg(test)]
mod tests;
