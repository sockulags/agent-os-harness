use super::*;
use crate::run_gate::goal;
use harness_contracts::{UserAction, VerificationSnapshot, VerificationStatus as Status};

fn status(
    project: &Path,
    state: &RunState,
    summary: Option<&str>,
    claims: &[ReviewClaim],
) -> Status {
    match state
        .decisions
        .as_deref()
        .and_then(|d| d.last())
        .map(|d| d.action)
    {
        Some(UserAction::Close) => return Status::Closed,
        Some(UserAction::Interrupt) => return Status::Interrupted,
        _ => {}
    }
    if state.interrupted == Some(true) {
        return Status::Interrupted;
    }
    if state.blocked.is_some() {
        return Status::Blocked;
    }
    if state.verified != Some(true) {
        if claims
            .iter()
            .any(|c| matches!(c.verdict.as_str(), "FAILED" | "NOT VERIFIED"))
        {
            return Status::Failed;
        }
        return Status::Pending;
    }
    let Some(accepted) = &state.report_digest else {
        return Status::Unconfirmed;
    };
    if crate::proof::capture(project, state).as_ref() != Some(accepted) {
        return Status::Stale;
    }
    match summary.and_then(|s| goal::matches_checkout(project, s, state)) {
        Some(true) => Status::Current,
        Some(false) => Status::Stale,
        None => Status::Unconfirmed,
    }
}

pub(super) fn describe(project: &Path, state: &RunState, review: &mut ThreadReview) {
    let summary = review.summary.as_deref();
    let status = status(project, state, summary, &review.claims);
    let revision = summary.and_then(|s| {
        s.lines().rev().find_map(|line| {
            let marker = line
                .strip_prefix("<!-- agent-os-evidence: ")?
                .strip_suffix(" -->")?;
            let (sha, _) = marker.split_once(' ')?;
            (sha.len() == 40 && sha.bytes().all(|b| b.is_ascii_hexdigit())).then(|| sha.to_owned())
        })
    });
    let (outcome, criteria, retired) = goal::criteria(state);
    review.verification = Some(VerificationSnapshot {
        status,
        outcome,
        criteria,
        retired,
        revision,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::worktree::git;
    use harness_contracts::{RunDecision, RunPhase};

    #[test]
    fn inspect_the_accepted_checkout_and_artifact_after_reopening() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        git(root, &["init", "-q"]).unwrap();
        std::fs::write(root.join(".gitignore"), ".agent-os/\nthreads/\n").unwrap();
        git(root, &["add", ".gitignore"]).unwrap();
        git(
            root,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.test",
                "commit",
                "-qm",
                "init",
            ],
        )
        .unwrap();
        let sha = git(root, &["rev-parse", "HEAD"]).unwrap();
        let dir = root.join(crate::run_gate::EVIDENCE).join("demo");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("summary.md"),
            format!("<!-- agent-os-evidence: {} e3b0c44298fc -->", sha.trim()),
        )
        .unwrap();
        std::fs::write(
            dir.join("evidence.json"),
            r#"{"claims":[{"claim":"opens","verdict":"VERIFIED","treatment":{"text":"log.txt"}}]}"#,
        )
        .unwrap();
        let log = dir.join("log.txt");
        std::fs::write(&log, "pass").unwrap();
        let mut state = RunState {
            run: Some("demo".into()),
            verified: Some(true),
            phase: RunPhase::Ended,
            ..Default::default()
        };
        state.report_digest = crate::proof::capture(root, &state);
        let store = ThreadStore::new(root.join("threads"));
        let thread = store.create("Test", "fake", root.to_str()).unwrap();
        thread.save_run_state(&state).unwrap();
        let read = || {
            thread_review(&store, &thread.meta().id, None, false)
                .unwrap()
                .verification
                .unwrap()
        };
        assert_eq!(read().status, Status::Current);
        std::fs::write(root.join("different.txt"), "after").unwrap();
        assert_eq!(read().status, Status::Stale);
        std::fs::remove_file(root.join("different.txt")).unwrap();
        std::fs::write(&log, "fail").unwrap();
        assert_eq!(read().status, Status::Stale);
        std::fs::remove_file(log).unwrap();
        assert_eq!(read().status, Status::Stale);
        state.report_digest = None;
        thread.save_run_state(&state).unwrap();
        assert_eq!(read().status, Status::Unconfirmed);
    }

    #[test]
    fn a_replaced_check_is_not_part_of_the_current_goal() {
        let state = RunState {
            acceptance: Some("Bounded goal: Demo | opens | exports".into()),
            decisions: Some(vec![RunDecision {
                action: UserAction::Acceptance,
                instruction: "New check: opens | exports".into(),
                previous_check: Some("Bounded goal: Demo | opens | saves".into()),
                value: "opens | exports".into(),
                archive: false,
                at_ms: 42,
            }]),
            ..Default::default()
        };
        let mut review = ThreadReview::default();
        describe(Path::new("."), &state, &mut review);
        let goals = review.verification.unwrap();
        assert_eq!(goals.criteria, ["opens", "exports"]);
        assert_eq!(goals.retired, ["saves"]);
        assert_eq!(goals.status, Status::Pending);
    }
}
