//! Obstacles that block a run.

use super::*;

pub(super) fn blocker(reason: String, needs_review: bool) -> RunBlock {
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

pub(super) fn obstacle(claim: &Value, number: usize) -> Option<RunBlock> {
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
