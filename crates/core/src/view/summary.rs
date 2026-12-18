use super::*;

pub(super) fn count(number: usize, one: &str, many: &str) -> Option<String> {
    match number {
        0 => None,
        1 => Some(one.to_owned()),
        _ => Some(many.replace('#', &number.to_string())),
    }
}

/// Spec 45: Harness calls by name, in first-call order, "delegate ×2 · wait_workers".
fn harness_tools(steps: &[ThreadItem]) -> Option<String> {
    let mut named: Vec<(&str, usize)> = Vec::new();
    for step in steps {
        if let ThreadItem::HarnessTool { tool, .. } = step {
            match named.iter_mut().find(|(name, _)| name == tool) {
                Some((_, calls)) => *calls += 1,
                None => named.push((tool, 1)),
            }
        }
    }
    if named.is_empty() {
        return None;
    }
    let names: Vec<String> = named
        .into_iter()
        .map(|(name, calls)| match calls {
            1 => name.to_owned(),
            _ => format!("{name} ×{calls}"),
        })
        .collect();
    Some(names.join(" · "))
}

/// "read 3 files · 2 edits · ran 1 command": what an activity line says.
pub(super) fn summary(steps: &[ThreadItem]) -> String {
    let tools = |kinds: &[&str]| {
        steps
            .iter()
            .filter(|step| matches!(step, ThreadItem::Tool { kind, .. } if kinds.contains(&kind.as_str())))
            .count()
    };
    let known = [
        "read", "edit", "delete", "move", "execute", "search", "fetch",
    ];
    let other = steps
        .iter()
        .filter(
            |step| matches!(step, ThreadItem::Tool { kind, .. } if !known.contains(&kind.as_str())),
        )
        .count();
    let harness = harness_tools(steps);
    let thoughts = steps
        .iter()
        .filter(|step| matches!(step, ThreadItem::Thought { .. }))
        .count();
    let parts: Vec<String> = [
        count(tools(&["read"]), "read 1 file", "read # files"),
        count(tools(&["edit", "delete", "move"]), "1 edit", "# edits"),
        count(tools(&["execute"]), "ran 1 command", "ran # commands"),
        count(tools(&["search"]), "1 search", "# searches"),
        count(tools(&["fetch"]), "1 fetch", "# fetches"),
        count(other, "1 other step", "# other steps"),
        harness,
        count(thoughts, "thought", "thought # times"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if parts.is_empty() {
        "checked by the gate".to_owned()
    } else {
        parts.join(" · ")
    }
}
