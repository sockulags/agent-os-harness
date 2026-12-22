use super::*;
use harness_acp::tasks::TASK;
use harness_contracts::SubagentStatus;

/// A stopped thread can continue if the last main turn never ended, or it lost a worker or a
/// background command. The agent also starts turns by itself, without a user message.
/// A provider error offers Try again instead. A new user message starts a fresh turn.
pub fn interrupted(entries: &[LedgerEntry]) -> bool {
    let mut ended = false;
    let mut worked = false;
    for entry in entries.iter().rev() {
        match &entry.event {
            ThreadEvent::WorkerFinished { worker, report, .. }
                if report == crate::session::ORPHAN_REPORT
                    && !crate::graph::work(entries, 0)
                        .previous
                        .contains(worker.as_str()) =>
            {
                return true;
            }
            _ if entry.worker.is_some() => {}
            ThreadEvent::UserMessage { .. } => return !ended || lost_command(entries),
            ThreadEvent::ToolCallUpdate {
                id,
                status: Some(status),
                ..
            } if id.starts_with(TASK) && status == "interrupted" => return true,
            ThreadEvent::ToolCall { .. } | ThreadEvent::AgentMessage { .. } => worked = true,
            ThreadEvent::TurnEnded { .. } if worked && !ended => return true,
            ThreadEvent::TurnEnded { .. } | ThreadEvent::Error { .. } => ended = true,
            _ => {}
        }
    }
    lost_command(entries)
}

/// A background command without an end. It ended with Harness, unless the thread is live.
fn lost_command(entries: &[LedgerEntry]) -> bool {
    let mut ended = std::collections::HashSet::new();
    entries.iter().rev().any(|entry| match &entry.event {
        ThreadEvent::ToolCallUpdate {
            id,
            status: Some(status),
            ..
        } if id.starts_with(TASK) && !SubagentStatus::from_acp(status).active() => {
            ended.insert(id);
            false
        }
        ThreadEvent::Subagent { id, .. } => id.starts_with(TASK) && !ended.contains(id),
        _ => false,
    })
}

/// For work outside the task graph, check the last result per ID after the lead's
/// answer. Ordinary tool errors during a turn may already have been handled.
fn late_failure(entries: &[LedgerEntry], previous: &std::collections::BTreeSet<&str>) -> bool {
    let mut helpers = std::collections::HashSet::new();
    let mut failed = std::collections::HashSet::new();
    let mut finished = std::collections::HashSet::new();
    for entry in entries.iter().rev() {
        match &entry.event {
            ThreadEvent::WorkerFinished { worker, state, .. } if finished.insert(worker) => {
                if *state == WorkerState::Failed && !previous.contains(worker.as_str()) {
                    return true;
                }
            }
            _ if entry.worker.is_some() => {}
            ThreadEvent::ToolCallUpdate {
                id,
                status: Some(status),
                ..
            }
            | ThreadEvent::ToolCall { id, status, .. }
                if helpers.insert(id) && status == "failed" =>
            {
                failed.insert(id);
            }
            ThreadEvent::UserMessage { .. }
            | ThreadEvent::TurnEnded { .. }
            | ThreadEvent::RunEnded { .. } => break,
            _ => {}
        }
    }
    !failed.is_empty()
        && entries.iter().rev().any(|entry| {
            entry.worker.is_none()
                && matches!(&entry.event, ThreadEvent::Subagent { id, .. } if failed.contains(id))
        })
}

pub(super) fn idle_status(entries: &[LedgerEntry], plan_revision: u64) -> ThreadStatus {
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
    let work = crate::graph::work(entries, plan_revision);
    if interrupted(entries)
        || work
            .nodes
            .iter()
            .flatten()
            .any(|node| node.status == "failed")
        || late_failure(entries, &work.previous)
    {
        ThreadStatus::Stuck
    } else {
        ThreadStatus::Idle
    }
}
