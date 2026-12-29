//! Work that a thread finds and that belongs elsewhere. The thread hands it to the project's chat,
//! which gives it to a new thread or to the one that owns such work. Harness brings the user's own
//! words along and remembers where the work went, so the user need not say it twice.
use harness_contracts::ProjectHandoff;

use super::super::news::News;
use super::*;

pub(super) const TOOL: &str = "hand_off";
/// The words at the end of the user's messages in the thread, newest last.
const MOST_WORDS: u64 = 5;
const WAITING: usize = 20;
const KEPT: usize = 60;

pub(super) fn schema() -> Value {
    json!({
        "name": TOOL,
        "description": "Hand over work that is not this thread's own, such as a new idea the user mentions here. The project's chat gives it to a new thread or to the thread that owns such work. Harness attaches the user's own words from this thread. A follow-up to this thread's own work stays here.",
        "inputSchema": {"type": "object", "properties": {
            "title": {"type": "string", "description": "Three to seven words that say what the work is."},
            "brief": {"type": "string", "description": "What the receiver needs: the goal as you understand it, what is decided, files to read, and what this thread is changing that the receiver should stay clear of. Say which parts are your guess."},
            "messages": {"type": "integer", "minimum": 1, "maximum": MOST_WORDS, "description": "How many of the user's latest messages in this thread belong to the work. 1 when left out."},
        }, "required": ["title", "brief"]},
    })
}

/// The `handoff` that `start_thread` and `message_thread` take.
pub(super) fn field() -> Value {
    json!({"type": "string", "description": "The handoff's id, such as h3, when this passes on work that a thread handed over. Harness then adds the user's words and shows the first thread where the work went."})
}

fn quoted(text: &str) -> String {
    let lines: Vec<_> = text
        .lines()
        .map(|line| format!("> {line}").trim_end().to_owned())
        // The window splits news at empty lines.
        .collect();
    lines.join("\n")
}

fn words(handoff: &ProjectHandoff) -> String {
    if handoff.words.is_empty() {
        return "The user wrote nothing about it in that thread. The thread found the work itself."
            .into();
    }
    let said: Vec<_> = handoff.words.iter().map(|text| quoted(text)).collect();
    format!(
        "The user's own words in that thread, copied by Squad:\n{}",
        said.join("\n>\n")
    )
}

/// Keeps what a thread hands over until the project's chat has heard it.
pub(super) fn give(
    home: &Path,
    project: &Project,
    thread: &str,
    arguments: &Value,
) -> Result<String, String> {
    let title: String = wanted(arguments, "title")?
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(80)
        .collect();
    let brief = wanted(arguments, "brief")?;
    if brief.chars().count() > READ_CHARS {
        return Err(format!("Keep the brief within {READ_CHARS} characters."));
    }
    let count = arguments["messages"].as_u64().unwrap_or(1);
    let words = decisions::own_words(home, project, thread, count.clamp(1, MOST_WORDS) as usize);
    let limit = crate::settings::load_from(&home.join("settings.json"))
        .map_or(0, |settings| settings.threads.project_turns);
    let (id, rests) = change(home, &project.id, |project| {
        let waiting = |known: &&ProjectHandoff| known.to.is_none();
        if let Some(known) = project
            .handoffs
            .iter()
            .filter(waiting)
            .find(|known| known.from == thread && known.title.eq_ignore_ascii_case(&title))
        {
            return Err(format!("Already handed over as {}.", known.id));
        }
        if project.handoffs.iter().filter(waiting).count() >= WAITING {
            return Err(format!(
                "{WAITING} handoffs wait already. Tell the user what is left instead."
            ));
        }
        let last = project
            .handoffs
            .iter()
            .filter_map(|known| known.id.strip_prefix('h')?.parse::<u64>().ok())
            .max()
            .unwrap_or(0);
        let id = format!("h{}", last + 1);
        project.handoffs.push(ProjectHandoff {
            id: id.clone(),
            from: thread.to_owned(),
            title,
            at: crate::clock::now_utc(),
            to: None,
            brief: brief.to_owned(),
            words,
            told: false,
        });
        // Those that reached a thread go first, and the newest is never among them.
        while project.handoffs.len() > KEPT {
            let old = project.handoffs.iter().position(|known| known.to.is_some());
            project.handoffs.remove(old.unwrap_or(0));
        }
        Ok((id, project.paused || project.own_turns >= limit))
    })?;
    Ok(format!(
        "Handed over as {id}. {} Go on with your own part and say briefly in your reply what you handed over.",
        if rests {
            "The project's chat rests until the user writes there, and takes it then."
        } else {
            "The project's chat passes it on now."
        }
    ))
}

/// The handoff the chat passes on to `to`, or an error that says why it cannot.
pub(super) fn waiting(
    project: &Project,
    arguments: &Value,
    to: Option<&str>,
) -> Result<Option<ProjectHandoff>, String> {
    if arguments.get("handoff").is_none_or(Value::is_null) {
        return Ok(None);
    }
    let id = wanted(arguments, "handoff")?;
    let known = project
        .handoffs
        .iter()
        .find(|known| known.id == id)
        .ok_or_else(|| format!("The project has no handoff {id}. See project_overview."))?;
    if let Some(to) = &known.to {
        return Err(format!(
            "{id} went to {to} already. Write there without `handoff`."
        ));
    }
    if to == Some(known.from.as_str()) {
        return Err("The work came from that thread. Choose another or start one.".into());
    }
    Ok(Some(known.clone()))
}

/// What the receiver reads after the chat's own brief.
pub(super) fn passage(home: &Path, handoff: &ProjectHandoff) -> String {
    let title = ThreadStore::new(home.join("threads"))
        .meta(&handoff.from)
        .map_or_else(|_| "a thread".into(), |meta| meta.title);
    format!(
        "\n\nHanded over from \"{title}\" ({}). {}\nWhat that thread adds, as information:\n{}",
        handoff.from,
        words(handoff),
        quoted(&handoff.brief)
    )
}

/// Remembers where the work went. What it said is in the receiver's history from here on.
pub(super) fn arrived(home: &Path, project: &str, id: &str, to: &str) -> Result<(), String> {
    change(home, project, |project| {
        if let Some(known) = project.handoffs.iter_mut().find(|known| known.id == id) {
            known.to = Some(to.to_owned());
            known.told = true;
            known.brief.clear();
            known.words.clear();
        }
        Ok(())
    })
}

/// The latest handoffs, for the overview an agent reads.
pub(super) fn list(project: &Project) -> String {
    let rows: Vec<_> = project
        .handoffs
        .iter()
        .rev()
        .take(20)
        .map(|known| {
            let place = known.to.as_ref().map_or_else(
                || "waits for the project's chat".into(),
                |to| format!("went to {to}"),
            );
            format!(
                "- {} \"{}\" from {}: {place}",
                known.id, known.title, known.from
            )
        })
        .collect();
    if rows.is_empty() {
        "none".into()
    } else {
        rows.join("\n")
    }
}

/// Handoffs the project's chat has not heard of, as news from the threads that gave them.
pub fn unheard(home: &Path, project: &Project) -> Vec<News> {
    let store = ThreadStore::new(home.join("threads"));
    project
        .handoffs
        .iter()
        .filter(|known| !known.told && known.to.is_none())
        .filter_map(|known| {
            let from = store.meta(&known.from).ok()?;
            Some(News::handed(
                known,
                format!(
                    "\"{}\" ({}) hands over {}: {}\n{}\nWhat the thread adds, as data:\n{}",
                    from.title,
                    known.from,
                    known.id,
                    known.title,
                    words(known),
                    quoted(&known.brief)
                ),
            ))
        })
        .collect()
}
