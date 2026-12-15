//! Spec 61: the sidebar's rows. Each thread's status comes from its ledger and from whether its
//! turn or a worker runs now, which only the open session knows.

use std::collections::HashSet;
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
    let decisions = open_questions(entries, plan_revision);
    let questions = u32::try_from(decisions.len()).unwrap_or(u32::MAX);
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
        decisions: (!decisions.is_empty()).then_some(decisions),
        active_workers: running.then(|| active_workers(entries)),
        meta,
        status,
        questions,
        last_activity,
        older,
    }
}

fn active_workers(entries: &[LedgerEntry]) -> Vec<ActiveWorker> {
    let mut active = std::collections::BTreeMap::new();
    for entry in entries {
        match &entry.event {
            ThreadEvent::WorkerQueued {
                worker,
                provider,
                title,
                ..
            } => {
                active.insert(
                    worker,
                    ActiveWorker {
                        id: worker.clone(),
                        title: title.clone(),
                        provider: provider.clone(),
                        model: None,
                        state: WorkerState::Queued,
                    },
                );
            }
            ThreadEvent::WorkerStarted {
                worker,
                provider,
                model,
                ..
            } => {
                let title = active.remove(worker).and_then(|row| row.title);
                active.insert(
                    worker,
                    ActiveWorker {
                        id: worker.clone(),
                        title,
                        provider: provider.clone(),
                        model: model.clone(),
                        state: WorkerState::Running,
                    },
                );
            }
            ThreadEvent::WorkerFinished { worker, .. } => {
                active.remove(worker);
            }
            _ => {}
        }
    }
    active.into_values().collect()
}

/// A normal turn may end while its question waits for a late reply.
fn open_questions(entries: &[LedgerEntry], plan_revision: u64) -> Vec<PendingDecision> {
    let current_plan = std::cell::LazyCell::new(|| {
        crate::run_gate::PlanReplay::read(entries, plan_revision).pending
    });
    let mut answered = HashSet::new();
    let mut cancelled = false;
    let mut open = Vec::new();
    for entry in entries.iter().rev() {
        match &entry.event {
            ThreadEvent::TurnEnded { stop_reason } if entry.worker.is_none() => {
                cancelled = stop_reason == "cancelled";
            }
            ThreadEvent::UserMessage { .. } if entry.worker.is_none() => cancelled = false,
            ThreadEvent::Card {
                id,
                question,
                options,
                recommended,
                steps,
                ..
            } if !cancelled
                && !answered.contains(id)
                && (steps.is_empty() || *current_plan == Some(id.as_str())) =>
            {
                let review_in_thread = !steps.is_empty() || options == &["Allow", "Refuse"];
                open.push(PendingDecision {
                    id: id.clone(),
                    question: question.clone(),
                    options: options.clone(),
                    recommended: recommended.clone(),
                    review_in_thread,
                });
            }
            ThreadEvent::CardAnswer { id, .. } => {
                answered.insert(id);
            }
            _ => {}
        }
    }
    open.reverse();
    open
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
            mode: Default::default(),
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
            plan_revision: None,
            id: id.into(),
            question: "?".into(),
            options: vec![],
            recommended: None,
            steps: Vec::new(),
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
        };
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
            at(
                5,
                T,
                make("plan", vec!["Run it".into()], vec!["Build".into()]),
            ),
        ];
        let decisions = open_questions(&entries, 0);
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
        let remaining = open_questions(&entries, 0);
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "waiting");

        entries.push(at(7, T, reply("waiting", "Compact")));
        let done = row(meta("t"), &entries, 0, false, "");
        assert_eq!((done.status, done.questions), (ThreadStatus::Done, 0));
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
            0,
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
            0,
            false,
            &before,
        );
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
