use super::*;

/// A stopped thread can continue if the last main turn never ended, or it lost a worker.
/// A provider error offers Try again instead. A new user message starts a fresh turn.
pub fn interrupted(entries: &[LedgerEntry]) -> bool {
    let mut ended = false;
    for entry in entries.iter().rev() {
        match &entry.event {
            ThreadEvent::WorkerFinished { report, .. }
                if report == crate::session::ORPHAN_REPORT =>
            {
                return true;
            }
            _ if entry.worker.is_some() => {}
            ThreadEvent::UserMessage { .. } => return !ended,
            ThreadEvent::TurnEnded { .. } | ThreadEvent::Error { .. } => ended = true,
            _ => {}
        }
    }
    false
}

/// The main agent's last word was an error: after Lucas's last message, an error came and no
/// turn ended cleanly after it.
pub(super) fn idle_status(entries: &[LedgerEntry]) -> ThreadStatus {
    for entry in entries.iter().rev().filter(|entry| entry.worker.is_none()) {
        match &entry.event {
            ThreadEvent::Gate {
                decision: harness_contracts::Decision::Blocked,
                ..
            } => return ThreadStatus::Blocked,
            ThreadEvent::Gate {
                rule,
                decision: harness_contracts::Decision::Refused,
                reason,
                ..
            } if rule == "turn-end" => {
                return if reason.contains("is not verified.") {
                    ThreadStatus::Blocked
                } else {
                    ThreadStatus::Stuck
                };
            }
            ThreadEvent::Error { .. } => return ThreadStatus::Stuck,
            ThreadEvent::UserMessage { .. } | ThreadEvent::RunEnded { .. } => break,
            ThreadEvent::TurnEnded { stop_reason } if stop_reason == "end_turn" => break,
            _ => {}
        }
    }
    if interrupted(entries) {
        ThreadStatus::Stuck
    } else {
        ThreadStatus::Done
    }
}
