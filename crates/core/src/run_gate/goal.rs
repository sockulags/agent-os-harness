use super::*;
use harness_contracts::{RunDecision, UserAction};

const PREFIX: &str = "Bounded goal:";
const FORMAT: &str =
    "Use Bounded goal: outcome | criterion | criterion with distinct, nonempty criteria.";

/// RunState owns the current check and each decision preserves the previous check.
pub(super) struct Goal<'a> {
    pub outcome: &'a str,
    pub criteria: Vec<&'a str>,
    history: &'a [RunDecision],
}

fn parts(text: &str) -> Vec<&str> {
    text.split('|').map(str::trim).collect()
}

impl<'a> Goal<'a> {
    fn parse(check: &'a str) -> Option<Self> {
        let body = check.trim().strip_prefix(PREFIX)?;
        let (outcome, criteria) = body.split_once('|').unwrap_or((body, ""));
        Some(Self {
            outcome: outcome.trim(),
            criteria: parts(criteria),
            history: &[],
        })
    }

    pub fn read(state: &'a RunState) -> Option<Self> {
        let mut goal = Self::parse(state.acceptance.as_deref()?)?;
        goal.history = state.decisions.as_deref().unwrap_or_default();
        Some(goal)
    }

    pub fn revised(&self, decision: &RunDecision) -> Option<String> {
        let check = match decision.action {
            UserAction::Goal if !decision.value.contains('|') => {
                let criteria = self.criteria.join(" | ");
                format!("{PREFIX} {} | {criteria}", decision.value)
            }
            UserAction::Acceptance => format!("{PREFIX} {} | {}", self.outcome, decision.value),
            _ => return None,
        };
        let valid = Goal::parse(&check)?.valid();
        valid.then_some(check)
    }

    fn valid(&self) -> bool {
        !self.outcome.is_empty()
            && self
                .criteria
                .iter()
                .enumerate()
                .all(|(i, item)| !item.is_empty() && !self.criteria[..i].contains(item))
    }

    pub fn coverage(&self, claims: &[Value]) -> Result<(), String> {
        if !self.valid() {
            return Err(FORMAT.into());
        }
        for criterion in &self.criteria {
            if !claims
                .iter()
                .any(|claim| claim["claim"].as_str() == Some(*criterion))
            {
                return Err(format!("Missing evidence for criterion: {criterion}"));
            }
        }
        Ok(())
    }

    /// Reuse only a continuously required criterion in the same scope and checkout.
    pub fn since(&self, claim: &Value, code: u64, newest: u64) -> u64 {
        let Some(name) = claim["claim"]
            .as_str()
            .filter(|name| self.criteria.contains(name))
        else {
            return newest;
        };
        self.history.iter().fold(code, |floor, entry| {
            if entry.action == UserAction::Acceptance
                && entry
                    .previous_check
                    .as_deref()
                    .and_then(Self::parse)
                    .is_some_and(|prior| prior.criteria.contains(&name))
            {
                floor
            } else {
                floor.max(entry.at_ms)
            }
        })
    }
}

pub(super) fn invalid_goal(check: &str) -> bool {
    Goal::parse(check).is_some_and(|goal| !goal.valid() || check.contains(['\n', '\r']))
}

pub(super) fn check_refusal(state: &RunState, check: &str) -> Option<String> {
    if check.trim().is_empty() {
        return Some("Give an observable acceptance check.".into());
    }
    if invalid_goal(check) {
        return Some(FORMAT.into());
    }
    if state
        .acceptance
        .as_deref()
        .is_some_and(|original| original != check.trim())
    {
        return Some("Only a direct user instruction can change the acceptance check. Read gate_status and omit check on later stages.".into());
    }
    None
}

/// Derive review criteria with exactly the parser that decides run completion.
pub(crate) fn criteria(state: &RunState) -> (Option<String>, Vec<String>, Vec<String>) {
    let Some(goal) = Goal::read(state).filter(Goal::valid) else {
        return (state.acceptance.clone(), vec![], vec![]);
    };
    let mut retired = Vec::new();
    for prior in goal
        .history
        .iter()
        .filter_map(|d| d.previous_check.as_deref().and_then(Goal::parse))
    {
        for name in prior.criteria {
            if !goal.criteria.contains(&name) && !retired.iter().any(|old| old == name) {
                retired.push(name.to_owned());
            }
        }
    }
    (
        Some(goal.outcome.to_owned()),
        goal.criteria.into_iter().map(String::from).collect(),
        retired,
    )
}

pub(crate) fn matches_checkout(project: &Path, summary: &str, state: &RunState) -> Option<bool> {
    let tree = snapshot(project)?;
    let commit = tree.commit.as_deref()?;
    let stamp = beta_stamp(&tree.root, Some(commit)).ok()?;
    let actual = summary.lines().rev().find_map(|line| {
        line.strip_prefix("<!-- agent-os-evidence: ")?
            .strip_suffix(" -->")
    })?;
    if stamp != actual || ReviewScope::stale(project, state) {
        return Some(false);
    }
    // A beta stamp alone only covers names of untracked files. Require the
    // independent review's content digest when comparing a dirty checkout.
    if state.review_stamp.is_none() && !stamp.ends_with(" e3b0c44298fc") {
        return None;
    }
    Some(true)
}
