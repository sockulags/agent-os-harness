//! Spec 61: the sidebar's rows. Each thread's status comes from its ledger and from whether its
//! turn or a worker runs now, which only the open session knows.

use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

use harness_contracts::{LedgerEntry, ThreadEvent, ThreadMeta, ThreadRow, ThreadStatus};

use crate::clock;

/// The time before which a done thread counts as older, as ledger time text. RFC 3339 times in
/// UTC sort as text, so no date library is needed to compare them.
pub fn fold_before(now: SystemTime, hours: u64) -> String {
    let seconds = now.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    clock::format_utc(seconds.saturating_sub(hours.saturating_mul(3600)), 0)
}

/// One thread's row. `running` is true while its turn or one of its workers runs.
pub fn row(
    meta: ThreadMeta,
    entries: &[LedgerEntry],
    running: bool,
    fold_before: &str,
) -> ThreadRow {
    let questions = open_questions(entries);
    let status = if questions > 0 {
        ThreadStatus::Waiting
    } else if running {
        ThreadStatus::Running
    } else {
        idle_status(entries)
    };
    let last_activity = entries
        .last()
        .map_or_else(|| meta.created_at.clone(), |entry| entry.at.clone());
    let older = status == ThreadStatus::Done && last_activity.as_str() < fold_before;
    ThreadRow {
        meta,
        status,
        questions,
        last_activity,
        older,
    }
}

/// Cards with no answer in a turn that has not ended. A turn that ended took its cards with it,
/// so they wait for nobody.
fn open_questions(entries: &[LedgerEntry]) -> u32 {
    let mut open: Vec<&str> = Vec::new();
    let mut answered: HashSet<&str> = HashSet::new();
    for entry in entries {
        match &entry.event {
            ThreadEvent::Card { id, .. } => open.push(id),
            ThreadEvent::CardAnswer { id, .. } => {
                answered.insert(id);
            }
            ThreadEvent::TurnEnded { .. } if entry.worker.is_none() => open.clear(),
            _ => {}
        }
    }
    let waiting = open.iter().filter(|id| !answered.contains(*id)).count();
    u32::try_from(waiting).unwrap_or(u32::MAX)
}

/// The main agent's last word was an error: after Lucas's last message, an error came and no
/// turn ended cleanly after it.
fn idle_status(entries: &[LedgerEntry]) -> ThreadStatus {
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
    ThreadStatus::Done
}

/// Rows in sidebar order: pinned first, then the latest activity first. Archived threads leave.
pub fn sorted(mut rows: Vec<ThreadRow>) -> Vec<ThreadRow> {
    rows.retain(|row| !row.meta.archived);
    rows.sort_by(|a, b| {
        b.meta
            .pinned
            .cmp(&a.meta.pinned)
            .then_with(|| b.last_activity.cmp(&a.last_activity))
            .then_with(|| b.meta.id.cmp(&a.meta.id))
    });
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::Trust;

    fn meta(id: &str) -> ThreadMeta {
        ThreadMeta {
            id: id.into(),
            title: id.into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-09T10:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Trust::default(),
            pinned: false,
            archived: false,
        }
    }

    fn at(seq: u64, at: &str, event: ThreadEvent) -> LedgerEntry {
        LedgerEntry {
            seq,
            at: at.into(),
            worker: None,
            event,
        }
    }

    fn card(id: &str) -> ThreadEvent {
        ThreadEvent::Card {
            id: id.into(),
            question: "?".into(),
            options: vec![],
            recommended: None,
            steps: Vec::new(),
        }
    }

    const T: &str = "2026-12-09T11:00:00.000Z";

    #[test]
    fn open_cards_are_questions_and_win_over_running() {
        let entries = vec![
            at(
                1,
                T,
                ThreadEvent::UserMessage {
                    text: "go".into(),
                    attachments: Vec::new(),
                },
            ),
            at(2, T, card("a")),
            at(3, T, card("b")),
            at(
                4,
                T,
                ThreadEvent::CardAnswer {
                    id: "a".into(),
                    answer: "yes".into(),
                    auto: false,
                },
            ),
        ];
        let row = row(meta("t"), &entries, true, "2026-12-08T11:00:00.000Z");
        assert_eq!((row.status, row.questions), (ThreadStatus::Waiting, 1));
    }

    #[test]
    fn a_turn_that_ended_drops_its_cards() {
        let entries = vec![
            at(1, T, card("a")),
            at(
                2,
                T,
                ThreadEvent::TurnEnded {
                    stop_reason: "cancelled".into(),
                },
            ),
        ];
        assert_eq!(
            row(meta("t"), &entries, false, "").status,
            ThreadStatus::Done
        );
    }

    #[test]
    fn an_error_after_the_last_message_is_stuck_until_lucas_writes() {
        let mut entries = vec![
            at(
                1,
                T,
                ThreadEvent::UserMessage {
                    text: "go".into(),
                    attachments: Vec::new(),
                },
            ),
            at(
                2,
                T,
                ThreadEvent::Error {
                    message: "boom".into(),
                },
            ),
        ];
        assert_eq!(
            row(meta("t"), &entries, false, "").status,
            ThreadStatus::Stuck
        );
        assert_eq!(
            row(meta("t"), &entries, true, "").status,
            ThreadStatus::Running
        );
        entries.push(at(
            3,
            T,
            ThreadEvent::UserMessage {
                text: "again".into(),
                attachments: Vec::new(),
            },
        ));
        assert_eq!(
            row(meta("t"), &entries, false, "").status,
            ThreadStatus::Done
        );
    }

    #[test]
    fn done_threads_fold_after_the_set_hours() {
        let now = UNIX_EPOCH + std::time::Duration::from_secs(20_796 * 86_400 + 12 * 3600);
        let before = fold_before(now, 24);
        assert_eq!(before, "2026-12-08T12:00:00.000Z");
        let old = row(
            meta("t"),
            &[at(
                1,
                "2026-12-08T11:59:00.000Z",
                ThreadEvent::UserMessage {
                    text: "x".into(),
                    attachments: Vec::new(),
                },
            )],
            false,
            &before,
        );
        let new = row(
            meta("t"),
            &[at(
                1,
                "2026-12-08T12:01:00.000Z",
                ThreadEvent::UserMessage {
                    text: "x".into(),
                    attachments: Vec::new(),
                },
            )],
            false,
            &before,
        );
        assert!(old.older);
        assert!(!new.older);
        assert_eq!(
            row(meta("t"), &[], false, &before).last_activity,
            "2026-12-09T10:00:00.000Z"
        );
    }

    #[test]
    fn pinned_first_then_latest_and_archived_left_out() {
        let mut pinned = row(meta("p"), &[], false, "");
        pinned.meta.pinned = true;
        let mut archived = row(
            meta("a"),
            &[at(1, "2026-12-09T23:00:00.000Z", card("x"))],
            false,
            "",
        );
        archived.meta.archived = true;
        let recent = row(
            meta("r"),
            &[at(
                1,
                T,
                ThreadEvent::UserMessage {
                    text: "x".into(),
                    attachments: Vec::new(),
                },
            )],
            false,
            "",
        );
        let order: Vec<String> = sorted(vec![recent, archived, pinned])
            .into_iter()
            .map(|row| row.meta.id)
            .collect();
        assert_eq!(order, ["p", "r"]);
    }
}
