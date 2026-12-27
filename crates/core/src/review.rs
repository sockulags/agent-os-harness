//! On-demand review of the thread's current run. Never apply or stage a change here.

use harness_contracts::{ConflictThread, PathConflict};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use base64::{Engine, engine::general_purpose::STANDARD};
use harness_contracts::{ArtifactPreview, EvidenceSide, ReviewArtifact};
use harness_contracts::{
    LedgerEntry, ReviewClaim, Role, RunRecord, RunState, ThreadEvent, ThreadReview,
};
use serde_json::Value;

use crate::ledger::ThreadStore;
use crate::run_gate::evidence_dir;

mod changes;
mod evidence;
mod verification;
pub use changes::{file_patch, keep_seen, thread_changes};
use evidence::{evidence, review_dir};

// A ceiling on each untrusted file or process response, including when it grows while read.
const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReviewAction {
    Fix,
    Proceed,
    Unclassified,
}

/// Accept both the reviewer format and older numbered Markdown findings.
/// Severity labels in prose or examples do not identify a finding.
pub(crate) fn action(report: &str) -> ReviewAction {
    static LABEL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?i)^\s*(?:[-*+]|\d+[.)])?\s*[*#_\x60\[ |]*P([0-3])\b").unwrap()
    });
    let mut minor = false;
    let mut code = false;
    for line in report.lines() {
        if line.trim_start().starts_with("```") {
            code = !code;
            continue;
        }
        if !code && let Some(label) = LABEL.captures(line) {
            if &label[1] != "3" {
                return ReviewAction::Fix;
            }
            minor = true;
        }
    }
    let status = report
        .trim()
        .lines()
        .next_back()
        .unwrap_or_default()
        .trim_matches(|c: char| !c.is_ascii_alphanumeric())
        .to_ascii_uppercase()
        .replace([' ', '-'], "_");
    match status.as_str() {
        "INCONCLUSIVE" | "BLOCKED" => ReviewAction::Unclassified,
        "APPROVED" | "APPROVE" | "NO_FINDINGS" => ReviewAction::Proceed,
        "CHANGES_REQUESTED" | "CHANGES_NEEDED" if !minor => ReviewAction::Fix,
        _ if minor => ReviewAction::Proceed,
        _ => ReviewAction::Unclassified,
    }
}

#[cfg(test)]
mod priority_tests {
    use super::*;
    #[test]
    fn priorities_override_the_summary_and_ignore_prose() {
        for label in [
            "1. **P1. Bug**",
            "2) [P2] Bug",
            "- P0: unsafe",
            "### P2 broken",
            "| P1 | stale |",
        ] {
            assert_eq!(
                action(&format!("{label}\nP3: polish\nAPPROVED")),
                ReviewAction::Fix
            );
        }
        assert_eq!(
            action("No P1 or P2 findings.\n**APPROVED**"),
            ReviewAction::Proceed
        );
        assert_eq!(
            action("3. **P3. Optional**\nCHANGES_REQUESTED"),
            ReviewAction::Proceed
        );
        assert_eq!(action("No result yet"), ReviewAction::Unclassified);
        assert_eq!(action("CHANGES_REQUESTED"), ReviewAction::Fix);
    }
}

pub(crate) fn valid_run(run: &str) -> bool {
    !run.is_empty()
        && run
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub(crate) fn read_evidence(project: &Path, run: &str, name: &str) -> Result<String, String> {
    read_report(project, evidence_dir(project), run, name)
}

fn read_report(project: &Path, folder: &str, run: &str, name: &str) -> Result<String, String> {
    if !valid_run(run) || !matches!(name, "summary.md" | "evidence.json" | "harness.json") {
        return Err("Invalid run or evidence file name.".into());
    }
    String::from_utf8(artifact_bytes(project, folder, run, name)?).map_err(|e| e.to_string())
}

pub(crate) fn artifact_path(
    project: &Path,
    folder: &str,
    run: &str,
    name: &str,
) -> Result<PathBuf, String> {
    if !valid_run(run)
        || name.is_empty()
        || name.contains(':')
        || name
            .split(['/', '\\'])
            .any(|s| matches!(s, "" | "." | ".."))
    {
        return Err("Invalid evidence path.".into());
    }
    let project = project.canonicalize().map_err(|e| e.to_string())?;
    let path = project.join(folder).join(run).join(name);
    let target = path
        .canonicalize()
        .map_err(|_| format!("Evidence unavailable: {name}"))?;
    if target != path || !target.is_file() {
        return Err(format!("{name} must be a regular file in this run."));
    }
    Ok(target)
}

fn artifact_bytes(project: &Path, folder: &str, run: &str, name: &str) -> Result<Vec<u8>, String> {
    let target = artifact_path(project, folder, run, name)?;
    let mut bytes = Vec::new();
    File::open(target)
        .and_then(|f| f.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes))
        .map_err(|e| format!("{name}: {e}"))?;
    if bytes.len() > MAX_BYTES {
        return Err(format!("{name} is too large to review."));
    }
    Ok(bytes)
}

fn review_state(store: &ThreadStore, id: &str, live: Option<RunState>) -> Result<RunState, String> {
    match live {
        Some(state) => Ok(state),
        None => store
            .run_state(id)
            .map(Option::unwrap_or_default)
            .map_err(|e| e.to_string()),
    }
}

pub fn review_artifact(
    store: &ThreadStore,
    id: &str,
    live: Option<RunState>,
    run: &str,
    path: &str,
) -> Result<ArtifactPreview, String> {
    let state = review_state(store, id, live)?;
    if state.run.as_deref() != Some(run) {
        return Err("This run has changed. Refresh the review.".into());
    }
    let meta = store.meta(id).map_err(|e| e.to_string())?;
    let project = Path::new(
        meta.project
            .as_deref()
            .ok_or("This thread has no folder.")?,
    );
    let mut review = ThreadReview::default();
    let folder = review_dir(project, run, &state);
    evidence(project, folder, run, &mut review);
    if !review
        .claims
        .iter()
        .flat_map(|claim| &claim.artifacts)
        .any(|file| file.path == path)
    {
        return Err("File is not listed in this run.".into());
    }
    let bytes = artifact_bytes(project, folder, run, path)?;
    if bytes.is_empty() {
        return Err("The evidence file is empty.".into());
    }
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return String::from_utf8(bytes)
            .map(ArtifactPreview::Text)
            .map_err(|_| "Unsupported evidence format.".into());
    };
    Ok(ArtifactPreview::Image(format!(
        "data:{mime};base64,{}",
        STANDARD.encode(bytes)
    )))
}

fn record(entries: &[LedgerEntry], review: &mut ThreadReview) {
    let mut reviewers = HashMap::new();
    let mut cards = HashMap::new();
    for entry in entries {
        match &entry.event {
            ThreadEvent::WorkerStarted {
                worker,
                role: Role::Reviewer,
                provider,
                ..
            } => {
                reviewers.insert(worker, provider);
            }
            ThreadEvent::WorkerFinished {
                worker,
                report,
                state,
                ..
            } => {
                if let Some(provider) = reviewers.remove(worker) {
                    review
                        .reviews
                        .push(format!("{provider} ({state:?}): {report}"));
                }
            }
            ThreadEvent::Card { id, question, .. } => {
                cards.insert(id, question);
            }
            ThreadEvent::CardAnswer { id, answer, auto } => {
                if let Some(question) = cards.remove(id) {
                    let source = if *auto { "Automatic: " } else { "" };
                    review
                        .decisions
                        .push(format!("{question} {source}{answer}"));
                }
            }
            _ => {}
        }
    }
}

fn git(project: &Path, args: &[&str]) -> Result<(String, bool), String> {
    git_scoped(project, args, &OWN)
}

/// Everything but the files Harness and its checks leave behind.
const OWN: [&str; 3] = [".", ":(exclude).agent-os/evidence", ":(exclude).harness"];

fn git_scoped(project: &Path, args: &[&str], scope: &[&str]) -> Result<(String, bool), String> {
    let mut child = harness_acp::no_window(&mut Command::new("git"))
        .current_dir(project)
        .args(["--no-optional-locks", "-c", "core.quotePath=false"])
        .args(args)
        .arg("--")
        .args(scope)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut data = Vec::new();
    let read = child
        .stdout
        .take()
        .expect("piped")
        .take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut data);
    let truncated = data.len() > MAX_BYTES;
    if truncated || read.is_err() {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    read.map_err(|e| e.to_string())?;
    if !truncated && !status.success() {
        return Err("Git could not read the project, or the commit the work started from.".into());
    }
    data.truncate(MAX_BYTES);
    Ok((String::from_utf8_lossy(&data).into_owned(), truncated))
}

fn changes(project: &Path, state: &RunState, review: &mut ThreadReview) -> Result<(), String> {
    let base = state
        .base_commit
        .as_deref()
        .filter(|s| matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .unwrap_or("HEAD");
    review.scope = format!(
        "The files now, compared with {}. May include other edits.",
        &base[..base.len().min(8)]
    );
    let diff = [
        "diff",
        "--relative",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-renames",
        base,
    ];
    let (paths, truncated) = git(project, &[&diff[..], &["--name-only", "-z"]].concat())?;
    if truncated {
        return Err("Too many changed paths to display.".into());
    }
    review
        .files
        .extend(paths.split_terminator('\0').map(str::to_owned));
    let (untracked, truncated) = git(
        project,
        &["ls-files", "--others", "--exclude-standard", "-z"],
    )?;
    append_untracked(review, &untracked, truncated)
}

fn append_untracked(
    review: &mut ThreadReview,
    untracked: &str,
    truncated: bool,
) -> Result<(), String> {
    if truncated {
        return Err("The untracked file list is too large. The scan is incomplete.".into());
    }
    if !untracked.is_empty() {
        review
            .files
            .extend(untracked.split_terminator('\0').map(str::to_owned));
    }
    Ok(())
}

pub fn conflicts(
    active: Vec<(PathBuf, RunState, ConflictThread)>,
) -> Result<Vec<PathConflict>, String> {
    let mut repos = BTreeMap::<PathBuf, Vec<_>>::new();
    if active.len() < 2 {
        return Ok(Vec::new());
    }
    for (project, state, thread) in active {
        let Some(root) = project.ancestors().find(|p| p.join(".git").exists()) else {
            continue;
        };
        let common = crate::worktree::git(
            root,
            &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        )?;
        let repo = Path::new(common.trim_end())
            .canonicalize()
            .map_err(|e| e.to_string())?;
        repos
            .entry(repo)
            .or_default()
            .push((root.to_owned(), state, thread));
    }
    let mut result = Vec::new();
    for projects in repos.into_values().filter(|list| list.len() > 1) {
        let mut files = BTreeMap::<String, Vec<ConflictThread>>::new();
        for (root, state, thread) in projects {
            let mut review = ThreadReview::default();
            changes(&root, &state, &mut review)?;
            for path in review.files.into_iter().collect::<BTreeSet<_>>() {
                files.entry(path).or_default().push(thread.clone());
            }
        }
        for (path, threads) in files {
            if threads.len() < 2 {
                continue;
            }
            let contract = path
                .split('/')
                .any(|part| matches!(part, "contracts" | "schemas"))
                || path.ends_with(".proto")
                || path.ends_with(".schema.json");
            result.push(PathConflict {
                path,
                threads,
                contract,
            });
        }
    }
    Ok(result)
}

pub fn thread_review(
    store: &ThreadStore,
    id: &str,
    live: Option<RunState>,
) -> Result<ThreadReview, String> {
    let meta = store.meta(id).map_err(|e| e.to_string())?;
    let state = review_state(store, id, live)?;
    let entries = store.entries(id).map_err(|e| e.to_string())?;
    let mut review = ThreadReview {
        run: state.run.clone(),
        scope: "This thread has no folder.".into(),
        ..ThreadReview::default()
    };
    let start = entries
        .iter()
        .rposition(|entry| match &entry.event {
            ThreadEvent::StageBegun { run, .. } | ThreadEvent::RunEnded { run } => {
                Some(run) != state.run.as_ref()
            }
            _ => false,
        })
        .map_or(0, |i| i + 1);
    record(&entries[start..], &mut review);
    if let Some(project) = meta.project.as_deref().map(Path::new) {
        if let Some(run) = &state.run {
            let folder = review_dir(project, run, &state);
            evidence(project, folder, run, &mut review);
            verification::describe(project, &state, &mut review);
        }
        let start = RunState {
            base_commit: changes::base(project, &state, None).ok(),
            ..RunState::default()
        };
        if let Err(error) = changes(project, &start, &mut review) {
            review.warnings.push(error);
        }
    }
    if let Some(issue) = state.quality_issue {
        review.warnings.push(issue);
    }
    Ok(review)
}

#[cfg(test)]
mod tests;
