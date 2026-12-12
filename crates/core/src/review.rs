//! On-demand review of the thread's current run. Never apply or stage a change here.

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};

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
    let project = project.canonicalize().map_err(|e| e.to_string())?;
    let path = project.join(EVIDENCE).join(run).join(name);
    let target = path.canonicalize().map_err(|e| format!("{name}: {e}"))?;
    if target != path || !target.is_file() {
        return Err(format!("{name} must be a regular file in this run."));
    }
    let mut text = String::new();
    File::open(target)
        .and_then(|f| f.take((MAX_BYTES + 1) as u64).read_to_string(&mut text))
        .map_err(|e| format!("{name}: {e}"))?;
    if text.len() > MAX_BYTES {
        return Err(format!("{name} is too large to review."));
    }
    Ok(text)
}

fn report(review: &mut ThreadReview, value: &Value) {
    for item in value["claims"].as_array().into_iter().flatten() {
        let Some(claim) = item["claim"].as_str() else {
            continue;
        };
        let artifacts = ["baseline", "treatment"]
            .iter()
            .flat_map(|&side| {
                ["image", "text"]
                    .iter()
                    .filter_map(move |&kind| item[side][kind].as_str().map(str::to_owned))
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
                for check in record.checks {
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
                        artifacts: vec![check.log],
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
    if truncated {
        review
            .warnings
            .push("Too many untracked files to list.".into());
    } else if !untracked.is_empty() {
        review
            .warnings
            .push("Untracked files are listed by name only.".into());
        review
            .files
            .extend(untracked.split_terminator('\0').map(str::to_owned));
    }
    Ok(())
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
mod tests {
    use super::*;
    use crate::worktree::git;

    #[test]
    fn current_run_shows_tracked_diff_and_check_without_changing_the_index() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("project");
        std::fs::create_dir(&project).unwrap();
        git(&project, &["init", "-q"]).unwrap();
        std::fs::write(project.join("example.txt"), "before\n").unwrap();
        git(&project, &["add", "example.txt"]).unwrap();
        git(
            &project,
            &[
                "-c",
                "user.name=Harness",
                "-c",
                "user.email=harness@localhost",
                "commit",
                "-qm",
                "start",
            ],
        )
        .unwrap();
        let base = git(&project, &["rev-parse", "HEAD"]).unwrap();
        std::fs::write(project.join("example.txt"), "after\n").unwrap();
        std::fs::write(project.join("new.txt"), "not staged\n").unwrap();
        let store = ThreadStore::new(temp.path().join("threads"));
        let mut thread = store.create("Review", "test", project.to_str()).unwrap();
        thread
            .append(ThreadEvent::Card {
                id: "1".into(),
                question: "Which?".into(),
                options: vec![],
                recommended: None,
                steps: vec![],
            })
            .unwrap();
        thread
            .append(ThreadEvent::CardAnswer {
                id: "1".into(),
                answer: "Use A".into(),
                auto: false,
            })
            .unwrap();
        let run = RunState {
            run: Some("example".into()),
            base_commit: Some(base.trim().into()),
            ..Default::default()
        };
        thread.save_run_state(&run).unwrap();
        let id = &thread.meta().id;
        let dir = project.join(EVIDENCE).join("example");
        std::fs::create_dir_all(&dir).unwrap();
        let contents = serde_json::json!({
            "summary": "Changed the value.",
            "claims": [{
                "claim": "Shows after",
                "verdict": "VERIFIED",
                "check": "Read file",
                "treatment": {"text":"after.txt"}
            }]
        });
        std::fs::write(dir.join("evidence.json"), contents.to_string()).unwrap();
        std::fs::write(dir.join("summary.md"), "# Full review").unwrap();
        let compact = thread_review(&store, id, None, false).unwrap();
        assert_eq!(compact.files, ["example.txt", "new.txt"]);
        assert!(compact.diff.is_empty());
        assert_eq!(compact.claims[0].artifacts, ["after.txt"]);
        assert_eq!(compact.summary.as_deref(), Some("# Full review"));
        assert_eq!(compact.decisions, ["Which? Use A"]);
        let full = thread_review(&store, id, None, true).unwrap();
        assert!(full.diff.contains("+after"));
        assert!(!full.diff.contains("not staged"));
        assert!(git(&project, &["diff", "--cached"]).unwrap().is_empty());
    }

    #[test]
    fn evidence_is_bounded_and_cannot_escape_the_run() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let dir = root.join(EVIDENCE).join("example");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("summary.md");
        File::create(&file)
            .unwrap()
            .set_len((MAX_BYTES + 1) as u64)
            .unwrap();
        assert!(
            read_evidence(root, "example", "summary.md")
                .unwrap_err()
                .contains("too large")
        );
        assert!(read_evidence(root, "../example", "summary.md").is_err());
        assert!(read_evidence(root, "example", "../../secret").is_err());
        #[cfg(unix)]
        {
            let other = root.join("private");
            std::fs::write(&other, "private").unwrap();
            std::os::unix::fs::symlink(other, dir.join("evidence.json")).unwrap();
            assert!(read_evidence(root, "example", "evidence.json").is_err());
        }
    }
}
