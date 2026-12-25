//! What a running thread is on, for the line under its title.
use super::*;
use harness_contracts::{StepCount, StepStatus};

/// Long shell commands end up in tool titles; the sidebar shows one short line.
const LONGEST: usize = 120;

/// The words before a question are read, not glanced at.
const REASON: usize = 240;

/// The turn's start, unless the lead's turn has ended.
pub(super) fn turn_started(entries: &[LedgerEntry]) -> Option<String> {
    entries
        .iter()
        .rev()
        .filter(|entry| entry.worker.is_none())
        .find(|entry| {
            matches!(
                entry.event,
                ThreadEvent::UserMessage { .. } | ThreadEvent::TurnEnded { .. }
            )
        })
        .filter(|entry| matches!(entry.event, ThreadEvent::UserMessage { .. }))
        .map(|entry| entry.at.clone())
}

/// Why a stopped thread stopped, in one short line. Only an error says it in words for the user.
pub(super) fn problem(entries: &[LedgerEntry], status: ThreadStatus) -> Option<String> {
    if status != ThreadStatus::Stuck {
        return None;
    }
    let message = entries
        .iter()
        .rev()
        .filter(|entry| entry.worker.is_none())
        .find_map(|entry| match &entry.event {
            ThreadEvent::Error { message } => Some(Some(message)),
            ThreadEvent::UserMessage { .. } => Some(None),
            _ => None,
        })??;
    let line = message
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())?;
    Some(line.chars().take(LONGEST).collect())
}

/// What a finished thread came to, by how the lead's last reply begins. In a thread that waits, what
/// the lead said right before it asked: how that reply ends.
pub(super) fn result(entries: &[LedgerEntry], status: ThreadStatus) -> Option<String> {
    let waits = status == ThreadStatus::Waiting;
    if !waits && status != ThreadStatus::Idle {
        return None;
    }
    let reply = entries
        .iter()
        .rev()
        .filter(|entry| entry.worker.is_none())
        // What was said before the user's last message is no reason for a question after it.
        .take_while(|entry| !waits || !matches!(entry.event, ThreadEvent::UserMessage { .. }))
        .find_map(|entry| match &entry.event {
            ThreadEvent::AgentMessage { text } if !text.trim().is_empty() => Some(text),
            _ => None,
        })?;
    let mut lines = reply
        .lines()
        .map(|line| line.trim().replace(['*', '`'], ""))
        .filter(|line| line.starts_with(char::is_alphanumeric));
    let line = if waits {
        lines.next_back()
    } else {
        lines.next()
    }?;
    let sentence = if waits {
        line.rfind(". ")
            .map_or(line.as_str(), |end| &line[end + 2..])
    } else {
        line.find(". ")
            .map_or(line.as_str(), |end| &line[..end])
            .trim_end_matches('.')
    };
    let longest = if waits { REASON } else { LONGEST };
    Some(sentence.chars().take(longest).collect())
}

/// The lead's latest step in this turn. Nothing once it has started to answer.
pub(super) fn now(entries: &[LedgerEntry]) -> Option<String> {
    for entry in entries.iter().rev().filter(|entry| entry.worker.is_none()) {
        let text = match &entry.event {
            ThreadEvent::ToolCall { title, kind, .. } => {
                if title.trim().is_empty() {
                    kind
                } else {
                    title
                }
            }
            ThreadEvent::ToolCallUpdate {
                title: Some(title), ..
            } if !title.trim().is_empty() => title,
            ThreadEvent::ToolUse { tool, .. } => tool,
            ThreadEvent::AgentThought { .. } => "Thinking",
            ThreadEvent::AgentMessage { .. }
            | ThreadEvent::UserMessage { .. }
            | ThreadEvent::TurnEnded { .. } => return None,
            _ => continue,
        };
        let line = text.lines().next().unwrap_or_default().trim();
        return (!line.is_empty()).then(|| line.chars().take(LONGEST).collect());
    }
    None
}

/// How far the task list has come. A playbook named in the list is a label, not a step.
pub(super) fn steps(entries: &[LedgerEntry], plan_revision: u64) -> Option<StepCount> {
    let plan = crate::run_gate::PlanReplay::read(entries, plan_revision);
    let work = crate::graph::work(entries, plan_revision);
    let mut count = StepCount { done: 0, total: 0 };
    for (_, status) in work.steps(&plan).filter(|(text, _)| !is_playbook(text)) {
        count.total += 1;
        count.done += u32::from(StepStatus::from_acp(status) == StepStatus::Completed);
    }
    (count.total > 0).then_some(count)
}

fn is_playbook(text: &str) -> bool {
    let text = text.trim();
    text.strip_prefix("skills/work/")
        .unwrap_or(text)
        .strip_prefix("playbooks/")
        .and_then(|name| name.strip_suffix(".md"))
        .is_some_and(|name| !name.contains(['/', ' ']))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entries(events: Vec<ThreadEvent>) -> Vec<LedgerEntry> {
        events
            .into_iter()
            .enumerate()
            .map(|(index, event)| LedgerEntry {
                seq: index as u64 + 1,
                at: format!("2026-12-09T11:00:0{index}.000Z"),
                worker: None,
                event,
            })
            .collect()
    }

    #[test]
    fn a_finished_thread_says_how_its_last_reply_begins() {
        let said = |text: &str| entries(vec![ThreadEvent::AgentMessage { text: text.into() }]);
        let of = |text: &str| result(&said(text), ThreadStatus::Idle);
        assert_eq!(
            of("## Done\n\n**The receipts** follow `theme`. All 12 tests pass."),
            Some("The receipts follow theme".into())
        );
        assert_eq!(of("Version 1.2 is out."), Some("Version 1.2 is out".into()));
        assert_eq!(of("```\n```"), None);
        assert_eq!(result(&said("Still at it"), ThreadStatus::Running), None);
    }

    #[test]
    fn a_waiting_thread_says_what_came_right_before_the_question() {
        let said = ThreadEvent::AgentMessage {
            text: "The field is in place.\n\nThe total follows. The API does not say `why`.".into(),
        };
        let of = |events| result(&entries(events), ThreadStatus::Waiting);
        assert_eq!(
            of(vec![asked(), said.clone()]).as_deref(),
            Some("The API does not say why.")
        );
        assert_eq!(of(vec![said, asked()]), None);
    }

    fn tool(title: &str) -> ThreadEvent {
        ThreadEvent::ToolCall {
            id: "1".into(),
            title: title.into(),
            kind: "execute".into(),
            status: "in_progress".into(),
            diffs: vec![],
        }
    }

    fn asked() -> ThreadEvent {
        ThreadEvent::UserMessage {
            text: "go".into(),
            attachments: vec![],
        }
    }

    #[test]
    fn names_the_running_step_and_when_the_turn_began() {
        let mut log = entries(vec![asked(), tool("cargo test\n--all")]);
        assert_eq!(now(&log).as_deref(), Some("cargo test"));
        assert_eq!(
            turn_started(&log).as_deref(),
            Some("2026-12-09T11:00:00.000Z")
        );
        let mut worker = log[1].clone();
        worker.worker = Some("w1".into());
        worker.event = tool("worker step");
        log.push(worker);
        assert_eq!(now(&log).as_deref(), Some("cargo test"));
    }

    #[test]
    fn an_ended_turn_has_no_step_or_start() {
        let log = entries(vec![
            asked(),
            tool("cargo test"),
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ]);
        assert_eq!((now(&log), turn_started(&log)), (None, None));
        assert_eq!(now(&entries(vec![asked(), tool(" ")])).unwrap(), "execute");
    }

    #[test]
    fn counts_steps_without_the_playbook() {
        let log = entries(vec![ThreadEvent::Plan {
            plan_revision: Some(1),
            entries: vec![
                "playbooks/bug-fix.md".into(),
                "Find it".into(),
                "Fix it".into(),
            ],
            statuses: vec!["completed".into(), "completed".into(), "pending".into()],
        }]);
        assert_eq!(steps(&log, 1), Some(StepCount { done: 1, total: 2 }));
        assert_eq!(steps(&[], 0), None);
    }

    #[test]
    fn a_stuck_thread_says_its_last_error_until_the_user_writes_again() {
        let failed = |message: &str| ThreadEvent::Error {
            message: message.into(),
        };
        let mut log = entries(vec![asked(), failed("\nNo header row.\nat import.rs")]);
        let said = problem(&log, ThreadStatus::Stuck);
        assert_eq!(said.as_deref(), Some("No header row."));
        assert_eq!(problem(&log, ThreadStatus::Running), None);
        let mut worker = log[1].clone();
        worker.worker = Some("w1".into());
        worker.event = failed("a worker's own trouble");
        log.push(worker);
        assert_eq!(problem(&log, ThreadStatus::Stuck), said);
        let again = entries(vec![failed("old"), asked()]);
        assert_eq!(problem(&again, ThreadStatus::Stuck), None);
    }
}
