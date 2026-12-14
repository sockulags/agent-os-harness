use super::*;

/// Spec 45 rev 6: a finished turn keeps its last message, open cards, errors and settings in
/// view; the rest goes under one line.
pub(super) fn fold_turn(turn: Vec<ThreadItem>, stats: TurnStats) -> Vec<ThreadItem> {
    let last = turn
        .iter()
        .rposition(|item| matches!(item, ThreadItem::Agent { .. }));
    let mut folded = Vec::new();
    let mut kept = Vec::new();
    let mut reply = None;
    for (index, item) in turn.into_iter().enumerate() {
        match item {
            _ if Some(index) == last => reply = Some(item),
            ThreadItem::Aside { .. }
            | ThreadItem::Card { answer: None, .. }
            | ThreadItem::User { steered: true, .. }
            | ThreadItem::Error { .. }
            | ThreadItem::Render { .. }
            | ThreadItem::Setting { .. } => kept.push(item),
            other => folded.push(other),
        }
    }
    // Spec 75: what the turn showed stays in view under its reply, not inside the fold.
    let mut shown: Vec<MediaGroup> = Vec::new();
    for item in &mut folded {
        if let ThreadItem::Agent { media, .. } = item {
            shown.append(media);
        }
    }
    folded.retain(|item| !matches!(item, ThreadItem::Agent { text, .. } if text.is_empty()));
    if let Some(ThreadItem::Agent { media, .. }) = &mut reply
        && !shown.is_empty()
    {
        shown.append(media);
        *media = shown;
    }
    let mut items = Vec::new();
    if !folded.is_empty() {
        items.push(ThreadItem::Turn {
            summary: turn_summary(&folded),
            items: folded,
            seconds: stats.seconds,
            input_tokens: stats.input_tokens,
            output_tokens: stats.output_tokens,
        });
    }
    items.extend(kept);
    if let Some(ThreadItem::Agent { diffs, .. }) = &mut reply {
        *diffs = turn_diffs(&items);
    }
    items.extend(reply);
    items
}

/// Spec 68: the files a turn changed, one entry per file in first-change order.
fn turn_diffs(items: &[ThreadItem]) -> Vec<FileDiff> {
    let mut merged: Vec<FileDiff> = Vec::new();
    let steps = items.iter().flat_map(|item| match item {
        ThreadItem::Turn { items, .. } => items.iter().collect::<Vec<_>>(),
        other => vec![other],
    });
    let tools = steps.flat_map(|item| match item {
        ThreadItem::Activity { steps, .. } => steps.iter().collect::<Vec<_>>(),
        other => vec![other],
    });
    for tool in tools {
        let ThreadItem::Tool { diffs, .. } = tool else {
            continue;
        };
        for change in diffs {
            match merged.iter_mut().find(|known| known.path == change.path) {
                Some(known) => {
                    known.added += change.added;
                    known.removed += change.removed;
                    known.patch = format!("{}\n{}", known.patch, change.patch);
                }
                None => merged.push(change.clone()),
            }
        }
    }
    merged
}

/// What a folded turn's line says: its steps counted as an activity line does, plus refusals.
fn turn_summary(items: &[ThreadItem]) -> String {
    let steps: Vec<ThreadItem> = items
        .iter()
        .flat_map(|item| match item {
            ThreadItem::Activity { steps, .. } => steps.clone(),
            _ => Vec::new(),
        })
        .collect();
    let refused = items
        .iter()
        .filter(|item| {
            matches!(
                item,
                ThreadItem::Gate {
                    decision: Decision::Refused,
                    ..
                }
            )
        })
        .count();
    let parts: Vec<String> = [
        (!steps.is_empty()).then(|| summary(&steps)),
        count(refused, "1 refused", "# refused"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if parts.is_empty() {
        "worked".to_owned()
    } else {
        parts.join(" · ")
    }
}
