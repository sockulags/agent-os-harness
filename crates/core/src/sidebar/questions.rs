use super::*;
use std::collections::HashSet;

/// A normal turn may end while its question waits for a late reply.
pub(super) fn open_questions(
    entries: &[LedgerEntry],
    plan_revision: u64,
    running: bool,
) -> Vec<PendingDecision> {
    let current_plan = std::cell::LazyCell::new(|| {
        crate::run_gate::PlanReplay::read(entries, plan_revision).pending
    });
    let mut answered = HashSet::new();
    let mut cancelled = false;
    let mut open = Vec::new();
    for entry in entries.iter().rev() {
        match &entry.event {
            ThreadEvent::TurnEnded { stop_reason } if entry.worker.is_none() => {
                cancelled = stop_reason == "cancelled";
            }
            ThreadEvent::UserMessage { .. } if entry.worker.is_none() => cancelled = false,
            ThreadEvent::Card {
                id,
                question,
                options,
                recommended,
                steps,
                approval,
                set,
                ..
            } if !cancelled
                && !answered.contains(id)
                && (running || !crate::session::cards::permission(id, options))
                && (steps.is_empty() || *current_plan == Some(id.as_str())) =>
            {
                let review_in_thread = !steps.is_empty() || options == &["Allow", "Refuse"];
                open.push(PendingDecision {
                    id: id.clone(),
                    question: question.clone(),
                    options: options.clone(),
                    recommended: recommended.clone(),
                    review_in_thread,
                    approval: approval.clone(),
                    steps: (!steps.is_empty()).then(|| steps.clone()),
                    asked_at: Some(entry.at.clone()),
                    set: set.clone(),
                });
            }
            ThreadEvent::CardAnswer { id, .. } => {
                answered.insert(id);
            }
            _ => {}
        }
    }
    open.reverse();
    open
}
