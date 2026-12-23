//! What the view warns about: the same step failing again, and a thread that seems stuck.
use super::*;

fn repeated_failure(
    items: &[ThreadItem],
    threshold: u32,
    worker: Option<&str>,
) -> Option<RepeatedFailure> {
    let mut previous = None;
    let mut count = 0u32;
    for item in items.iter().rev().flat_map(|item| match item {
        ThreadItem::Activity { steps, .. } => steps.iter().rev(),
        other => std::slice::from_ref(other).iter().rev(),
    }) {
        match item {
            ThreadItem::Tool {
                title,
                kind,
                status,
                ..
            } if status == "failed" => {
                if title.trim().is_empty() || previous.is_some_and(|key| key != (kind, title)) {
                    break;
                }
                previous = Some((kind, title));
                count = count.saturating_add(1);
            }
            ThreadItem::Tool { status, .. } if status == "completed" => break,
            ThreadItem::User { .. } | ThreadItem::Turn { .. } | ThreadItem::TurnEnded { .. } => {
                break;
            }
            _ => {}
        }
    }
    let (_, title) = previous?;
    (count >= threshold).then(|| RepeatedFailure {
        title: title.clone(),
        count,
        worker: worker.map(str::to_owned),
    })
}

pub fn mark_repeated_failures(view: &mut ThreadView, threshold: u32) {
    view.repeated_failure = None;
    if threshold == 0 {
        return;
    }
    if view.turn_running {
        view.repeated_failure = repeated_failure(&view.items, threshold, None);
    }
    if view.repeated_failure.is_none() {
        view.repeated_failure = view
            .workers
            .iter()
            .filter(|worker| worker.state == WorkerState::Running)
            .find_map(|worker| repeated_failure(&worker.items, threshold, Some(&worker.id)));
    }
}

/// Spec 71: a thread that runs (its turn or a worker) and has had no new line in the ledger
/// for `minutes` seems stuck. A question waiting for the user is their turn, not a stall.
pub fn mark_stalled(view: &mut ThreadView, now_ms: u64, minutes: u64) {
    let waits_for_user = |items: &[ThreadItem]| {
        items.iter().any(|item| match item {
            ThreadItem::Card { answer, .. } => answer.is_none(),
            ThreadItem::Turn { items, .. } => items
                .iter()
                .any(|item| matches!(item, ThreadItem::Card { answer: None, .. })),
            ThreadItem::Activity { steps, .. } => steps
                .iter()
                .any(|item| matches!(item, ThreadItem::Card { answer: None, .. })),
            _ => false,
        })
    };
    let running = view.turn_running
        || view.subagents.iter().any(|h| h.status.active())
        || view
            .workers
            .iter()
            .any(|worker| worker.state == WorkerState::Running);
    let asking = waits_for_user(&view.items)
        || view
            .workers
            .iter()
            .any(|worker| waits_for_user(&worker.items));
    let quiet_since = view
        .last_activity_at
        .as_deref()
        .and_then(crate::clock::parse_utc_millis);
    view.stalled = minutes > 0
        && running
        && !asking
        && quiet_since.is_some_and(|since| now_ms.saturating_sub(since) >= minutes * 60_000);
}
