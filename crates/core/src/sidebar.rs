//! Spec 61: the sidebar's rows. Each thread's status comes from its ledger and from whether its
//! turn or a worker runs now, which only the open session knows.

use std::time::{SystemTime, UNIX_EPOCH};

use harness_contracts::{
    ActiveWorker, LedgerEntry, PendingDecision, ThreadEvent, ThreadMeta, ThreadRow, ThreadStatus,
    WorkerState,
};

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
    plan_revision: u64,
    running: bool,
    fold_before: &str,
) -> ThreadRow {
    let decisions = open_questions(entries, plan_revision, running);
    let questions = u32::try_from(decisions.len()).unwrap_or(u32::MAX);
    let status = if questions > 0 {
        ThreadStatus::Waiting
    } else if running {
        ThreadStatus::Running
    } else {
        let status = idle_status(entries, plan_revision);
        if matches!(
            status,
            ThreadStatus::Idle | ThreadStatus::Stuck | ThreadStatus::Blocked
        ) && meta.done_through == Some(entries.last().map_or(0, |entry| entry.seq))
        {
            ThreadStatus::Done
        } else {
            status
        }
    };
    let last_activity = entries
        .last()
        .map_or_else(|| meta.created_at.clone(), |entry| entry.at.clone());
    let last_message_at = entries
        .iter()
        .rev()
        .find(|entry| {
            entry.worker.is_none()
                && matches!(
                    entry.event,
                    ThreadEvent::UserMessage { .. }
                        | ThreadEvent::Steered { .. }
                        | ThreadEvent::SideQuestion { .. }
                )
        })
        .map(|entry| entry.at.clone());
    let mut row = ThreadRow {
        decisions: (!decisions.is_empty()).then_some(decisions),
        active_workers: running.then(|| active_workers(entries)),
        origin: meta
            .project
            .as_deref()
            .and_then(|path| crate::worktree::thread_origin(path.as_ref()))
            .map(|path| path.display().to_string()),
        meta,
        status,
        questions,
        last_activity,
        last_message_at,
        now: running.then(|| doing::now(entries)).flatten(),
        problem: doing::problem(entries, status),
        result: doing::result(entries, status),
        turn_started_at: running.then(|| doing::turn_started(entries)).flatten(),
        steps: running
            .then(|| doing::steps(entries, plan_revision))
            .flatten(),
        older: false,
    };
    row.fold(fold_before);
    row
}

mod active;
use active::active_workers;
mod doing;
mod trim;
pub use trim::trim;

mod questions;
use questions::open_questions;

mod idle;
use idle::idle_status;
pub use idle::interrupted;

mod order;
pub use order::sorted;
#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::Trust;

    mod interrupted;
    mod recency;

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
            confirmed_model_name: None,
            level_fallback: None,
            done_through: None,
            pinned: false,
            archived: false,
            member: None,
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
            plan_revision: None,
            id: id.into(),
            question: "?".into(),
            options: vec![],
            recommended: None,
            steps: Vec::new(),
            approval: None,
            set: None,
        }
    }

    const T: &str = "2026-12-09T11:00:00.000Z";

    #[test]
    fn overview_tracks_workers_while_a_question_is_open() {
        let mut entries = vec![
            at(
                1,
                T,
                ThreadEvent::WorkerQueued {
                    retry_of: None,
                    worker: "a".into(),
                    role: harness_contracts::Role::Builder,
                    provider: "fake".into(),
                    title: Some("Build".into()),
                    group: None,
                    routing_reason: None,
                },
            ),
            at(2, T, card("q")),
        ];
        let waiting = row(meta("t"), &entries, 0, true, "");
        assert_eq!(waiting.status, ThreadStatus::Waiting);
        assert_eq!(
            waiting.active_workers.unwrap()[0].state,
            WorkerState::Queued
        );
        entries.push(at(
            3,
            T,
            ThreadEvent::WorkerStarted {
                worker: "a".into(),
                role: harness_contracts::Role::Builder,
                provider: "fake".into(),
                model: Some("model".into()),
                model_set: true,
            },
        ));
        let workers = row(meta("t"), &entries, 0, true, "")
            .active_workers
            .unwrap();
        assert_eq!(workers[0].title.as_deref(), Some("Build"));
        assert_eq!(workers[0].state, WorkerState::Running);
        assert!(
            row(meta("t"), &entries, 0, false, "")
                .active_workers
                .is_none()
        );
        entries.push(at(
            4,
            T,
            ThreadEvent::WorkerFinished {
                worker: "a".into(),
                state: WorkerState::Done,
                report: String::new(),
                files: vec![],
            },
        ));
        assert!(
            row(meta("t"), &entries, 0, true, "")
                .active_workers
                .unwrap()
                .is_empty()
        );
    }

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
        let row = row(meta("t"), &entries, 0, true, "2026-12-08T11:00:00.000Z");
        assert_eq!((row.status, row.questions), (ThreadStatus::Waiting, 1));
        assert_eq!(row.decisions.unwrap()[0].id, "b");
    }

    #[test]
    fn only_ordinary_questions_can_be_answered_in_the_inbox() {
        let make = |id: &str, options: Vec<String>, steps: Vec<String>| ThreadEvent::Card {
            plan_revision: (!steps.is_empty()).then_some(1),
            id: id.into(),
            question: id.into(),
            recommended: options.first().cloned(),
            options,
            steps,
            approval: None,
            set: None,
        };
        let run = vec!["Run it".into()];
        let entries = [
            at(
                2,
                T,
                ThreadEvent::Plan {
                    plan_revision: Some(1),
                    entries: vec!["Build".into()],
                    statuses: vec![],
                },
            ),
            at(3, T, make("choose", vec!["Compact".into()], vec![])),
            at(
                4,
                T,
                make("access", vec!["Allow".into(), "Refuse".into()], vec![]),
            ),
            at(5, T, make("plan", run, vec!["Build".into()])),
        ];
        let decisions = open_questions(&entries, 0, true);
        assert_eq!(decisions.len(), 3);
        assert_eq!(decisions[0].recommended.as_deref(), Some("Compact"));
        assert!(!decisions[0].review_in_thread);
        assert!(decisions[1].review_in_thread);
        assert!(decisions[2].review_in_thread);
    }

    #[test]
    fn unanswered_cards_survive_normal_turns_until_a_late_answer() {
        let reply = |id: &str, answer: &str| ThreadEvent::CardAnswer {
            id: id.into(),
            answer: answer.into(),
            auto: false,
        };
        let end = |reason: &str| ThreadEvent::TurnEnded {
            stop_reason: reason.into(),
        };
        let mut entries = vec![
            at(1, T, card("waiting")),
            at(2, T, card("dismissed")),
            at(3, T, end("end_turn")),
            at(4, T, reply("dismissed", crate::session::DISMISSED)),
        ];
        let waiting = row(meta("t"), &entries, 0, false, "");
        assert_eq!(
            (waiting.status, waiting.questions),
            (ThreadStatus::Waiting, 1)
        );
        assert_eq!(waiting.decisions.unwrap()[0].id, "waiting");

        entries.push(at(5, T, card("cancelled")));
        entries.push(at(6, T, end("cancelled")));
        let remaining = open_questions(&entries, 0, true);
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "waiting");

        entries.push(at(7, T, reply("waiting", "Compact")));
        let done = row(meta("t"), &entries, 0, false, "");
        assert_eq!((done.status, done.questions), (ThreadStatus::Idle, 0));
        assert!(done.decisions.is_none());
    }

    #[test]
    fn cancellation_does_not_hide_a_worker_question_between_turns() {
        let mut question = at(2, T, card("worker-question"));
        question.worker = Some("w1".into());
        let entries = [
            at(
                1,
                T,
                ThreadEvent::TurnEnded {
                    stop_reason: "end_turn".into(),
                },
            ),
            question,
            at(
                3,
                T,
                ThreadEvent::UserMessage {
                    text: "Next task".into(),
                    attachments: vec![],
                },
            ),
            at(4, T, card("current-turn")),
            at(
                5,
                T,
                ThreadEvent::TurnEnded {
                    stop_reason: "cancelled".into(),
                },
            ),
        ];
        let waiting = row(meta("t"), &entries, 0, false, "");
        assert_eq!(
            (waiting.status, waiting.questions),
            (ThreadStatus::Waiting, 1)
        );
        assert_eq!(waiting.decisions.unwrap()[0].id, "worker-question");
    }

    #[test]
    fn a_cancelled_turn_drops_its_cards() {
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
            row(meta("t"), &entries, 0, false, "").status,
            ThreadStatus::Idle
        );
    }

    #[test]
    fn an_error_or_unfinished_retry_needs_attention_until_the_turn_ends() {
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
            row(meta("t"), &entries, 0, false, "").status,
            ThreadStatus::Stuck
        );
        assert_eq!(
            row(meta("t"), &entries, 0, true, "").status,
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
            row(meta("t"), &entries, 0, false, "").status,
            ThreadStatus::Stuck
        );
        entries.push(at(
            4,
            T,
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ));
        assert_eq!(
            row(meta("t"), &entries, 0, false, "").status,
            ThreadStatus::Idle
        );
    }

    #[test]
    fn idle_threads_fold_after_the_set_hours() {
        let now = UNIX_EPOCH + std::time::Duration::from_secs(20_796 * 86_400 + 12 * 3600);
        let before = fold_before(now, 24);
        assert_eq!(before, "2026-12-08T12:00:00.000Z");
        let completed = |time| {
            row(
                meta("t"),
                &[
                    at(
                        1,
                        time,
                        ThreadEvent::UserMessage {
                            text: "start".into(),
                            attachments: vec![],
                        },
                    ),
                    at(
                        2,
                        time,
                        ThreadEvent::TurnEnded {
                            stop_reason: "end_turn".into(),
                        },
                    ),
                ],
                0,
                false,
                &before,
            )
        };
        let old = completed("2026-12-08T11:59:00.000Z");
        let new = completed("2026-12-08T12:01:00.000Z");
        assert!(old.older);
        assert!(!new.older);
        assert_eq!(
            row(meta("t"), &[], 0, false, &before).last_activity,
            "2026-12-09T10:00:00.000Z"
        );
    }

    #[test]
    fn pinned_first_then_latest_and_archived_left_out() {
        let mut pinned = row(meta("p"), &[], 0, false, "");
        pinned.meta.pinned = true;
        let mut archived = row(
            meta("a"),
            &[at(1, "2026-12-09T23:00:00.000Z", card("x"))],
            0,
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
            0,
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
