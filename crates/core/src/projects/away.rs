//! What happened in a project while the user was away, as one summary instead of one message for
//! each thread.

use harness_contracts::{AwayItem, LedgerEntry, Project, ProjectAway, ThreadRow, ThreadStatus};

use super::news;
use crate::clock;

const WORDS: usize = 240;

/// Notes that the user is in the chat now. When that is the first time in `minutes`, gives the
/// moment they were last there.
pub fn arrive(project: &mut Project, now: &str, minutes: u32) -> Option<String> {
    let before = project.seen.replace(now.to_owned())?;
    let millis = |text: &str| clock::parse_utc_millis(text);
    let gone = millis(now)?.saturating_sub(millis(&before)?);
    (gone >= u64::from(minutes) * 60_000).then_some(before)
}

/// The first line that says something, without the marks of a heading or list.
fn first_line(text: &str) -> String {
    let line = text
        .lines()
        .map(|line| line.trim().trim_start_matches(['#', '-', '*', '>', ' ']))
        .find(|line| !line.is_empty())
        .unwrap_or_default()
        .replace("**", "")
        .replace('`', "");
    if line.chars().count() <= WORDS {
        return line;
    }
    format!("{}…", line.chars().take(WORDS).collect::<String>())
}

/// How one thread stands, if it matters to someone who left at `since`. A thread that waits,
/// stopped or works always does, however long ago that began.
pub fn item(row: &ThreadRow, entries: &[LedgerEntry], since: &str) -> Option<AwayItem> {
    let open = !matches!(row.status, ThreadStatus::Idle | ThreadStatus::Done);
    let when = clock::parse_utc_millis(&row.last_activity)?;
    if !open && when <= clock::parse_utc_millis(since)? {
        return None;
    }
    let words = news::of(row, entries).map(|news| first_line(&news.words));
    Some(AwayItem {
        thread: row.meta.id.clone(),
        title: row.meta.title.clone(),
        status: row.status,
        words: words.filter(|words| !words.is_empty()),
    })
}

/// None when nothing happened, so coming back to a quiet project shows nothing. Threads that only
/// stand as they did are no news by themselves.
pub fn summary(since: String, rows: &[(ThreadRow, Vec<LedgerEntry>)]) -> Option<ProjectAway> {
    let left = clock::parse_utc_millis(&since)?;
    let moved = rows
        .iter()
        .any(|(row, _)| clock::parse_utc_millis(&row.last_activity).is_some_and(|at| at > left));
    let items: Vec<_> = rows
        .iter()
        .filter_map(|(row, entries)| item(row, entries, &since))
        .collect();
    (moved && !items.is_empty()).then_some(ProjectAway { since, items })
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::ThreadEvent;

    const LEFT: &str = "2026-12-25T10:00:00.000Z";

    fn thread(title: &str, at: &str, event: ThreadEvent) -> (ThreadRow, Vec<LedgerEntry>) {
        let home = tempfile::tempdir().unwrap();
        let store = crate::ledger::ThreadStore::new(home.path());
        let mut meta = store.create(title, "fake", None).unwrap().meta().clone();
        meta.created_at = "2026-12-25T08:00:00.000Z".into();
        let entry = |seq, event| LedgerEntry {
            seq,
            at: at.into(),
            worker: None,
            event,
        };
        let ended = ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        };
        let mut entries = vec![entry(1, event)];
        if matches!(entries[0].event, ThreadEvent::AgentMessage { .. }) {
            entries.push(entry(2, ended));
        }
        (crate::sidebar::row(meta, &entries, 0, false, ""), entries)
    }

    fn said(text: &str) -> ThreadEvent {
        ThreadEvent::AgentMessage { text: text.into() }
    }

    #[test]
    fn a_short_break_is_not_away_and_every_visit_moves_the_mark() {
        let home = tempfile::tempdir().unwrap();
        let mut project = super::super::create(home.path(), "P", "", "chat").unwrap();
        assert_eq!(arrive(&mut project, LEFT, 30), None);
        assert_eq!(arrive(&mut project, "2026-12-25T10:29:00.000Z", 30), None);
        assert_eq!(arrive(&mut project, "2026-12-25T10:58:00.000Z", 30), None);
        assert_eq!(
            arrive(&mut project, "2026-12-25T12:00:00.000Z", 30).as_deref(),
            Some("2026-12-25T10:58:00.000Z")
        );
    }

    #[test]
    fn one_summary_says_what_ended_and_what_stopped_since_then() {
        let later = "2026-12-25T11:00:00.000Z";
        let error = ThreadEvent::Error {
            message: "No network".into(),
        };
        let rows = [
            thread("Old", "2026-12-25T09:00:00.000Z", said("Long done")),
            thread("New", later, said("\n## **The cart** works\nMore")),
            thread("Broken", later, error),
        ];
        let found = summary(LEFT.into(), &rows).unwrap();
        let words: Vec<_> = found
            .items
            .iter()
            .map(|item| (item.title.as_str(), item.words.as_deref()))
            .collect();
        assert_eq!(
            words,
            [
                ("New", Some("The cart works")),
                ("Broken", Some("No network"))
            ]
        );
        assert_eq!(summary(later.into(), &rows), None);
    }
}
