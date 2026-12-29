use super::*;

pub(super) fn count(number: usize, one: &str, many: &str) -> Option<String> {
    match number {
        0 => None,
        1 => Some(one.to_owned()),
        _ => Some(many.replace('#', &number.to_string())),
    }
}

/// What a Harness call did, for one and for several. The agent's own bookkeeping says nothing, and
/// opening the line still shows it.
fn said(tool: &str) -> Option<(&'static str, &'static str)> {
    Some(match tool {
        "delegate" => ("started 1 worker", "started # workers"),
        "stop_worker" => ("stopped 1 worker", "stopped # workers"),
        "start_thread" => ("started 1 thread", "started # threads"),
        "message_thread" => ("wrote to 1 thread", "wrote to threads # times"),
        "read_thread" | "read_project_thread" => ("read 1 thread", "read threads # times"),
        "ask_user" => ("asked you", "asked you # times"),
        "propose_plan" => ("made a plan", "made # plans"),
        "run_check" => ("ran 1 check", "ran # checks"),
        "show_media" | "show_html" => ("showed 1 result", "showed # results"),
        "add_repository" => ("added 1 repository", "added # repositories"),
        "remove_repository" => ("removed 1 repository", "removed # repositories"),
        "hand_off" => ("handed over work", "handed over work # times"),
        "write_project_memory" => ("saved to memory", "saved to memory # times"),
        "write_project_schedule" => ("saved 1 schedule", "saved # schedules"),
        "remove_project_schedule" => ("removed 1 schedule", "removed # schedules"),
        "write_preferences" => (
            "changed your preferences",
            "changed your preferences # times",
        ),
        "change_setting" => ("changed 1 setting", "changed # settings"),
        "read_skill" => ("read 1 skill", "read # skills"),
        "save_slide_style" => ("saved 1 slide style", "saved # slide styles"),
        "write_skill" => ("wrote 1 skill", "wrote # skills"),
        _ => return None,
    })
}

/// Harness calls in plain words, in first-call order: "started 2 workers · asked you".
fn harness_tools(steps: &[ThreadItem]) -> Option<String> {
    let mut named: Vec<((&str, &str), usize)> = Vec::new();
    for step in steps {
        if let ThreadItem::HarnessTool { tool, .. } = step
            && let Some(words) = said(tool)
        {
            match named.iter_mut().find(|(known, _)| *known == words) {
                Some((_, calls)) => *calls += 1,
                None => named.push((words, 1)),
            }
        }
    }
    let names: Vec<String> = named
        .into_iter()
        .filter_map(|((one, many), calls)| count(calls, one, many))
        .collect();
    (!names.is_empty()).then(|| names.join(" · "))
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
    let parts: Vec<String> = [
        count(tools(&["read"]), "read 1 file", "read # files"),
        count(tools(&["edit", "delete", "move"]), "1 edit", "# edits"),
        count(tools(&["execute"]), "ran 1 command", "ran # commands"),
        count(tools(&["search"]), "1 search", "# searches"),
        count(tools(&["fetch"]), "1 fetch", "# fetches"),
        count(other, "1 other step", "# other steps"),
        harness,
    ]
    .into_iter()
    .flatten()
    .collect();
    // A thought says nothing beside what was done.
    if !steps.is_empty()
        && steps
            .iter()
            .all(|step| matches!(step, ThreadItem::Thought { .. }))
    {
        "thought".to_owned()
    } else if parts.is_empty() {
        count(steps.len(), "1 step", "# steps").unwrap_or_default()
    } else {
        parts.join(" · ")
    }
}
