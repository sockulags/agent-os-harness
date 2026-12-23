use super::*;

/// Spec 73: one message, cut at `limit` characters with a note on how to read the rest.
fn clip_message(number: usize, text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return format!("#{number} {text}");
    }
    let kept: String = text.chars().take(limit).collect();
    format!("#{number} {kept}… (cut; read_thread with from {number} gives all of it)")
}

/// Spec 73: what a new main agent reads first. The user's first message, then the latest
/// messages back as far as `budget` characters and `limit` messages go. What is left out is
/// named, so the agent can read it with `read_thread`.
pub(super) fn handover(
    entries: &[LedgerEntry],
    plan_revision: u64,
    agent: &str,
    limit: usize,
    budget: usize,
    intro: &str,
) -> String {
    let messages = thread_messages(entries, agent);
    // A single message gets at most a quarter of the budget, so one long reply cannot crowd
    // out the rest.
    let each = (budget / 4).max(200);
    let mut used = 0;
    let mut kept: Vec<String> = Vec::new();
    let first_user = messages
        .iter()
        .find(|(_, text)| text.starts_with("User: "))
        .map(|(number, _)| *number);
    let mut first_line = None;
    if let Some(number) = first_user {
        let line = clip_message(number, &messages[number - 1].1, each);
        used += line.chars().count();
        first_line = Some((number, line));
    }
    let mut oldest_kept = messages.len() + 1;
    for (number, text) in messages.iter().rev() {
        if Some(*number) == first_user {
            oldest_kept = *number;
            continue;
        }
        if kept.len() >= limit {
            break;
        }
        let line = clip_message(*number, text, each);
        let size = line.chars().count();
        if used + size > budget && !kept.is_empty() {
            break;
        }
        used += size;
        kept.push(line);
        oldest_kept = *number;
    }
    kept.reverse();
    let after_first = first_line.as_ref().map_or(0, |(number, _)| *number);
    let left_out = oldest_kept.saturating_sub(after_first + 1);
    let mut lines = Vec::new();
    if let Some((number, line)) = first_line {
        lines.push(line);
        if left_out > 0 {
            lines.push(format!(
                "({left_out} messages, #{} to #{}, are left out here; read_thread gives them.)",
                number + 1,
                number + left_out
            ));
        }
    }
    lines.extend(kept);
    let mut plan = String::new();
    let replay = crate::run_gate::PlanReplay::read(entries, plan_revision);
    for (task, status) in crate::graph::work(entries, plan_revision).steps(&replay) {
        if plan.is_empty() {
            plan.push_str("\n\nThe task list as it stands:");
        }
        plan.push_str(&format!("\n- [{status}] {task}"));
    }
    format!(
        "{intro} Existing workers and worktrees are unchanged. The thread so far is context, oldest first. Read omitted messages with read_thread.\n\n{}{plan}\n\nContinue from the user's latest request below.",
        lines.join("\n\n")
    )
}
