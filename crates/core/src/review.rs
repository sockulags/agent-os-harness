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
use crate::run_gate::EVIDENCE;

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

fn valid_run(run: &str) -> bool {
    !run.is_empty()
        && run
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub(crate) fn read_evidence(project: &Path, run: &str, name: &str) -> Result<String, String> {
    if !valid_run(run) || !matches!(name, "summary.md" | "evidence.json" | "harness.json") {
        return Err("Invalid run or evidence file name.".into());
    }
    String::from_utf8(artifact_bytes(project, run, name)?).map_err(|e| e.to_string())
}

fn artifact_bytes(project: &Path, run: &str, name: &str) -> Result<Vec<u8>, String> {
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
    let path = project.join(EVIDENCE).join(run).join(name);
    let target = path
        .canonicalize()
        .map_err(|_| format!("Evidence unavailable: {name}"))?;
    if target != path || !target.is_file() {
        return Err(format!("{name} must be a regular file in this run."));
    }
    let mut bytes = Vec::new();
    File::open(target)
        .and_then(|f| f.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes))
        .map_err(|e| format!("{name}: {e}"))?;
    if bytes.len() > MAX_BYTES {
        return Err(format!("{name} is too large to review."));
    }
    Ok(bytes)
}

pub fn review_artifact(
    store: &ThreadStore,
    id: &str,
    live: Option<RunState>,
    run: &str,
    path: &str,
) -> Result<ArtifactPreview, String> {
    let state = match live {
        Some(state) => state,
        None => store
            .run_state(id)
            .map_err(|e| e.to_string())?
            .unwrap_or_default(),
    };
    if state.run.as_deref() != Some(run) {
        return Err("This run has changed. Refresh the review.".into());
    }
    let meta = store.meta(id).map_err(|e| e.to_string())?;
    let project = Path::new(meta.project.as_deref().ok_or("No project checkout.")?);
    let mut review = ThreadReview::default();
    evidence(project, run, &mut review);
    if !review
        .claims
        .iter()
        .flat_map(|claim| &claim.artifacts)
        .any(|file| file.path == path)
    {
        return Err("File is not listed in this run.".into());
    }
    let bytes = artifact_bytes(project, run, path)?;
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

fn report(review: &mut ThreadReview, value: &Value) {
    for item in value["claims"].as_array().into_iter().flatten() {
        let Some(claim) = item["claim"].as_str() else {
            continue;
        };
        let artifacts = ["baseline", "treatment"]
            .iter()
            .flat_map(|&side| {
                ["image", "text"].iter().filter_map(move |&kind| {
                    item[side][kind].as_str().map(|path| ReviewArtifact {
                        path: path.to_owned(),
                        side: if side == "baseline" {
                            EvidenceSide::Before
                        } else {
                            EvidenceSide::After
                        },
                    })
                })
            })
            .collect();
        review.claims.push(ReviewClaim {
            claim: claim.into(),
            verdict: item["verdict"].as_str().unwrap_or("INCONCLUSIVE").into(),
            check: item["check"]
                .as_str()
                .or_else(|| item["missing"].as_str())
                .unwrap_or_default()
                .into(),
            artifacts,
        });
    }
    for entry in value["decisions"].as_array().into_iter().flatten() {
        if let Some(decision) = entry["decision"].as_str() {
            let reason = entry["reason"].as_str().unwrap_or_default();
            review
                .decisions
                .push(format!("{decision} {reason}").trim().to_owned());
        }
    }
    if let Some(result) = value["review"]["result"].as_str() {
        let mode = value["review"]["mode"].as_str().unwrap_or("unspecified");
        review
            .reviews
            .push(format!("Reported review ({mode}): {result}"));
    }
    if let Some(summary) = value["summary"].as_str() {
        review.summary = Some(summary.to_owned());
    }
}

fn evidence(project: &Path, run: &str, review: &mut ThreadReview) {
    if !valid_run(run) {
        review
            .warnings
            .push("Cannot read evidence for an invalid run id.".into());
        return;
    }
    let dir = project.join(EVIDENCE).join(run);
    if dir.join("evidence.json").exists() {
        match read_evidence(project, run, "evidence.json")
            .and_then(|json| serde_json::from_str(&json).map_err(|e| format!("evidence.json: {e}")))
        {
            Ok(value) => report(review, &value),
            Err(error) => review.warnings.push(error),
        }
    }
    if dir.join("summary.md").exists() {
        match read_evidence(project, run, "summary.md") {
            Ok(text) => review.summary = Some(text),
            Err(error) => review.warnings.push(error),
        }
    }
    if dir.join("harness.json").exists() {
        match read_evidence(project, run, "harness.json").and_then(|json| {
            serde_json::from_str::<RunRecord>(&json).map_err(|e| format!("harness.json: {e}"))
        }) {
            Ok(record) if record.run == run => {
                let prefix = format!("{EVIDENCE}/{run}/");
                for check in record.checks {
                    let artifacts = match check.log.strip_prefix(&prefix) {
                        Some(path) => vec![ReviewArtifact {
                            path: path.to_owned(),
                            side: EvidenceSide::Log,
                        }],
                        None => {
                            review
                                .warnings
                                .push(format!("The log for {} is outside this run.", check.name));
                            Vec::new()
                        }
                    };
                    let verdict = match check.exit_code {
                        Some(0) => "VERIFIED",
                        Some(_) => "NOT VERIFIED",
                        None => "INCONCLUSIVE",
                    };
                    review.claims.push(ReviewClaim {
                        claim: format!("{} exits successfully", check.name),
                        verdict: verdict.into(),
                        check: match check.exit_code {
                            Some(code) => format!("{} (exit {code})", check.command),
                            None => check.command,
                        },
                        artifacts,
                    });
                }
            }
            Ok(_) => review
                .warnings
                .push("The check log belongs to another run.".into()),
            Err(error) => review.warnings.push(error),
        }
    }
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
    let mut child = harness_acp::no_window(&mut Command::new("git"))
        .current_dir(project)
        .args(["--no-optional-locks", "-c", "core.quotePath=false"])
        .args(args)
        .args([
            "--",
            ".",
            ":(exclude).agent-os/evidence",
            ":(exclude).harness",
        ])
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
        return Err("Git could not read this checkout or the run's base commit.".into());
    }
    data.truncate(MAX_BYTES);
    Ok((String::from_utf8_lossy(&data).into_owned(), truncated))
}

fn changes(
    project: &Path,
    state: &RunState,
    include_diff: bool,
    review: &mut ThreadReview,
) -> Result<(), String> {
    let base = state
        .base_commit
        .as_deref()
        .filter(|s| matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .unwrap_or("HEAD");
    review.scope = format!(
        "Current checkout against {}. May include other edits.",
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
    if include_diff && !review.files.is_empty() {
        let (patch, truncated) = git(project, &diff)?;
        review.diff = patch;
        if truncated {
            review
                .warnings
                .push("Only the beginning of this large diff is shown.".into());
        }
    }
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
            .warnings
            .push("Untracked files are listed by name only.".into());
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
            changes(&root, &state, false, &mut review)?;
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
    include_diff: bool,
) -> Result<ThreadReview, String> {
    let meta = store.meta(id).map_err(|e| e.to_string())?;
    let state = match live {
        Some(state) => state,
        None => store
            .run_state(id)
            .map_err(|e| e.to_string())?
            .unwrap_or_default(),
    };
    let entries = store.entries(id).map_err(|e| e.to_string())?;
    let mut review = ThreadReview {
        run: state.run.clone(),
        scope: "No project checkout.".into(),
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
            evidence(project, run, &mut review);
        }
        if let Err(error) = changes(project, &state, include_diff, &mut review) {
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
