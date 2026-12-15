use super::*;
use harness_contracts::{RunDecision, UserAction};
use std::sync::LazyLock;

pub(crate) fn closing(state: &RunState) -> bool {
    state
        .decisions
        .as_deref()
        .and_then(|d| d.last())
        .is_some_and(|d| matches!(d.action, UserAction::Close | UserAction::Interrupt))
}

fn parse(text: &str, state: &RunState) -> Option<RunDecision> {
    use UserAction::*;
    static CHANGE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)^(?:(?:ändra|byt ut|ersätt|byt|change|replace|set) (?:det |the )?",
            r"(acceptanskriteriet|acceptanskriterierna|målet|omfattningen|acceptance criteria|acceptance check|check|goal|scope) ",
            r"(?:till|mot|med|to|with) |(?:nytt|ny|nya|new) ",
            r"(mål|omfattning|acceptanskriterium|acceptanskriterier|kontroll|check|acceptance check|acceptance criteria|goal|scope):\s*)",
            r"(.+?)(?:[. ]+?(?:reason|skäl|anledning|orsak):\s*.+)?$"
        )).unwrap()
    });
    let instruction = text.trim();
    if instruction.contains(['\n', '\r', '?', '"', '“', '”', '\u{0060}']) {
        return None;
    }
    let line = instruction.trim_end_matches(['.', '!']);
    let line = ["jag vill ", "vänligen ", "please ", "i want to "]
        .into_iter()
        .find_map(|prefix| {
            line.get(..prefix.len())
                .filter(|head| head.to_lowercase() == prefix)
                .map(|_| &line[prefix.len()..])
        })
        .unwrap_or(line);
    let lower = line.to_lowercase();
    let (action, value, archive) = if let Some(fields) = CHANGE.captures(line) {
        let field = fields
            .get(1)
            .or_else(|| fields.get(2))?
            .as_str()
            .to_lowercase();
        let kind = match field.as_str() {
            "mål" | "målet" | "goal" => Goal,
            "omfattning" | "omfattningen" | "scope" => Scope,
            _ => Acceptance,
        };
        let value = fields[3].trim();
        if value.is_empty() {
            return None;
        }
        (kind, value.to_owned(), false)
    } else {
        let (command, archive) = [
            ", arkivera tråden",
            " och arkivera tråden",
            ". arkivera tråden",
            ", archive the thread",
            " and archive the thread",
        ]
        .iter()
        .find_map(|suffix| lower.strip_suffix(suffix).map(|s| (s, true)))
        .unwrap_or((&lower, false));
        let command = match command.split_once(". ") {
            Some((
                "det laggar inte längre"
                | "det fungerar nu"
                | "problemet är löst"
                | "it works now"
                | "the issue is resolved",
                tail,
            )) => tail.trim(),
            Some(_) => return None,
            None => command,
        };
        let command = match command
            .split_once(" eftersom ")
            .or_else(|| command.split_once(" because "))
        {
            Some((action, reason))
                if !reason.trim().is_empty() && !reason.contains(['.', '!', ';']) =>
            {
                action
            }
            Some(_) => return None,
            None => command,
        };
        let action = match command {
            "arbetet klart" | "arbetet är klart" | "work complete" if archive => Close,
            "jag är nöjd, avsluta"
            | "avsluta arbetet"
            | "avsluta undersökningen"
            | "avsluta felsökningen"
            | "stäng utan att verifiera"
            | "avsluta utan verifiering"
            | "close without verification"
            | "stop the investigation"
            | "close this work" => Close,
            "avbryt arbetet" | "avbryt körningen" | "cancel this run" | "cancel the work" => {
                Interrupt
            }
            _ => return None,
        };
        (action, String::new(), archive)
    };
    Some(RunDecision {
        action,
        instruction: instruction.into(),
        previous_check: state.acceptance.clone(),
        value,
        archive,
        at_ms: now_ms(),
    })
}

impl RunHub {
    pub(crate) fn interrupted(&self) {
        self.0.lock().state.interrupted = Some(true);
    }

    pub(crate) fn decision_context(&self) -> String {
        let gate = self.0.lock();
        if gate.state.decisions.is_none() {
            return String::new();
        }
        let mut context = gate.decision_status().join("\n");
        if gate
            .state
            .decisions
            .as_ref()
            .and_then(|d| d.last())
            .is_some_and(|d| d.archive)
        {
            context.push_str("\nHarness will archive after this reply.");
        }
        context
    }

    pub(crate) fn user_instruction(&self, text: &str) -> bool {
        let mut gate = self.0.lock();
        let state = &mut gate.state;
        let Some(entry) = parse(text, state) else {
            return false;
        };
        if state.phase == RunPhase::Ended || closing(state) {
            return false;
        }
        if matches!(entry.action, UserAction::Goal | UserAction::Acceptance) {
            if let Some(goal) = goal::Goal::read(state) {
                let Some(check) = goal.revised(&entry) else {
                    return false;
                };
                state.acceptance = Some(check);
            } else if entry.action == UserAction::Acceptance {
                if goal::invalid_goal(&entry.value) {
                    return false;
                }
                state.acceptance = Some(entry.value.clone());
            }
        }
        let history = state.decisions.get_or_insert_with(Vec::new);
        history.push(entry);
        state.blocked = None;
        state.quality_issue = None;
        state.ending = false;
        state.follow_ups = 0;
        state.plan_revision += 1;
        state.held_tasks = None;
        state.plan_approved = false;
        state.tasks = false;
        state.review_stamp = None;
        state.review_worker = None;
        state.delivered_review = None;
        state.reviewer_completed = None;
        state.reviewer_started = false;
        state.review_requires_changes = None;
        state.paused = false;
        true
    }
}

impl RunGate {
    pub(super) fn check_revision(&self, data: &Value, summary: &str) -> Result<(), String> {
        let Some(history) = &self.state.decisions else {
            return Ok(());
        };
        let revision = history.len();
        if data["decisionRevision"].as_u64() != Some(revision as u64)
            || data["acceptance"].as_str() != self.state.acceptance.as_deref()
            || summary.lines().nth(2) != Some(format!("Decision revision: {revision}").as_str())
            || self.state.acceptance.as_ref().is_some_and(|check| {
                summary.lines().nth(3) != Some(format!("Acceptance check: {check}").as_str())
            })
        {
            return Err(format!(
                "Regenerate evidence for decisionRevision {revision} with the current acceptance."
            ));
        }
        Ok(())
    }
}
