//! The thread's plan and its approval, replayed from the ledger.

use super::*;

pub(crate) struct PlanReplay<'a> {
    tasks: &'a [String],
    statuses: &'a [String],
    revision: u64,
    pub(crate) pending: Option<&'a str>,
    approved: bool,
}

impl<'a> PlanReplay<'a> {
    pub(crate) fn read(entries: &'a [LedgerEntry], saved_revision: u64) -> Self {
        let mut revision = 0;
        let mut tasks: &[String] = &[];
        let mut statuses: &[String] = &[];
        let mut pending = None;
        let mut approved = false;
        for entry in entries.iter().filter(|entry| entry.worker.is_none()) {
            match &entry.event {
                ThreadEvent::Plan {
                    plan_revision,
                    entries,
                    statuses: progress,
                } => {
                    let next = plan_revision.unwrap_or(revision);
                    if next < revision {
                        continue;
                    }
                    if next > revision {
                        revision = next;
                        pending = None;
                        approved = false;
                    }
                    if next >= saved_revision {
                        tasks = entries;
                        statuses = progress;
                    }
                }
                ThreadEvent::UserMessage { .. }
                    if !tasks.is_empty()
                        && statuses.len() >= tasks.len()
                        && statuses[..tasks.len()]
                            .iter()
                            .all(|status| status == "completed") =>
                {
                    tasks = &[];
                    statuses = &[];
                }
                ThreadEvent::Card {
                    id,
                    plan_revision,
                    steps,
                    ..
                } if !steps.is_empty() => {
                    pending =
                        (revision != 0 && *plan_revision == Some(revision)).then_some(id.as_str());
                    approved = false;
                }
                ThreadEvent::CardAnswer { id, answer, auto } if pending == Some(id.as_str()) => {
                    approved = !auto && answer == PLAN_RUN;
                    pending = None;
                }
                _ => {}
            }
        }
        Self {
            tasks,
            statuses,
            revision: saved_revision.max(revision),
            pending: pending.filter(|_| revision >= saved_revision),
            approved: approved && revision == saved_revision,
        }
    }

    pub(crate) fn steps(&self) -> impl Iterator<Item = (&str, &str)> {
        self.tasks.iter().enumerate().map(|(index, task)| {
            let status = self.statuses.get(index).map_or("pending", String::as_str);
            (task.as_str(), status)
        })
    }
}

impl RunGate {
    pub(crate) fn restore_plan<'a>(&mut self, entries: &'a [LedgerEntry]) -> Option<&'a str> {
        Self::replay_plan(&mut self.state, entries)
    }

    pub(crate) fn replay_plan<'a>(
        state: &mut RunState,
        entries: &'a [LedgerEntry],
    ) -> Option<&'a str> {
        let plan = PlanReplay::read(entries, state.plan_revision);
        state.plan_approved &= plan.approved;
        state.plan_revision = plan.revision;
        plan.pending
    }
}
