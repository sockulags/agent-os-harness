//! What a running thread's row still needs of its ledger, so a long history stays out of memory.
use super::*;
use harness_acp::tasks::TASK;

/// Leaves entries that give the same `row` as the whole ledger, now and after any later event.
/// Everything that reads entries in `row` must be listed here; the test below compares them.
pub fn trim(entries: &mut Vec<LedgerEntry>) {
    for entry in entries.iter_mut() {
        match &mut entry.event {
            ThreadEvent::ToolCall { diffs, .. } | ThreadEvent::ToolCallUpdate { diffs, .. } => {
                *diffs = Vec::new();
            }
            ThreadEvent::ToolUse {
                arguments, result, ..
            } => {
                *arguments = String::new();
                *result = String::new();
            }
            ThreadEvent::AgentThought { text } => *text = String::new(),
            ThreadEvent::UserMessage { text, attachments } => {
                *text = String::new();
                *attachments = Vec::new();
            }
            _ => {}
        }
    }
    let lead = |entry: &LedgerEntry| entry.worker.is_none();
    let Some(turn) = entries
        .iter()
        .rposition(|e| lead(e) && matches!(e.event, ThreadEvent::UserMessage { .. }))
    else {
        return;
    };
    let reply = entries[..turn].iter().rposition(|e| {
        lead(e) && matches!(&e.event, ThreadEvent::AgentMessage { text } if !text.trim().is_empty())
    });
    let mut index = 0;
    entries.retain(|entry| {
        let keep = index >= turn || Some(index) == reply || !settled(&entry.event);
        index += 1;
        keep
    });
    if entries.capacity() > entries.len() * 2 {
        entries.shrink_to(entries.len() + entries.len() / 4);
    }
}

/// Events that say nothing about the row once the user has written again.
fn settled(event: &ThreadEvent) -> bool {
    match event {
        ThreadEvent::ToolCallUpdate { id, .. } => !id.starts_with(TASK),
        ThreadEvent::ToolCall { .. }
        | ThreadEvent::ToolUse { .. }
        | ThreadEvent::AgentThought { .. }
        | ThreadEvent::AgentMessage { .. }
        | ThreadEvent::Media { .. }
        | ThreadEvent::Render { .. }
        | ThreadEvent::RenderLog { .. }
        | ThreadEvent::Context { .. }
        | ThreadEvent::Usage { .. }
        | ThreadEvent::Gate { .. }
        | ThreadEvent::Error { .. } => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests;
