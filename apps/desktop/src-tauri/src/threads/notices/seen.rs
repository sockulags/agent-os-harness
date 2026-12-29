//! Which news about a thread has been told, so each is told once.
use harness_contracts::{PendingDecision, ThreadStatus};
use std::collections::HashSet;

/// The computer and the phones each have their own, since one can be told what the other is not.
#[derive(Default)]
pub(crate) struct Seen {
    pub(super) computer: Track,
    pub(super) phones: Track,
}

#[derive(Default)]
pub(super) struct Track {
    status: Option<ThreadStatus>,
    cards: HashSet<String>,
    last_seq: u64,
}

impl Track {
    pub(super) fn foreground(&mut self, cards: HashSet<String>) {
        self.status = None;
        self.cards = cards;
    }

    pub(super) fn background<'a>(
        &mut self,
        status: ThreadStatus,
        cards: &'a [PendingDecision],
        seq: u64,
    ) -> Vec<Option<&'a PendingDecision>> {
        // Worker and main-agent snapshots can arrive out of order.
        if seq < self.last_seq {
            return vec![];
        }
        self.last_seq = seq;
        let before = self.status.replace(status);
        let new = match status {
            ThreadStatus::Waiting => cards
                .iter()
                .filter(|card| !self.cards.contains(&card.id))
                .map(Some)
                .collect(),
            ThreadStatus::Running
            | ThreadStatus::Queued
            | ThreadStatus::Paused
            | ThreadStatus::Done => Vec::new(),
            _ if before.is_some_and(|previous| previous != status) => vec![None],
            _ => Vec::new(),
        };
        self.cards = cards.iter().map(|card| card.id.clone()).collect();
        new
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(id: &str) -> PendingDecision {
        PendingDecision {
            id: id.into(),
            question: format!("Allow {id}?"),
            options: vec!["Allow".into(), "Refuse".into()],
            recommended: None,
            review_in_thread: true,
            asked_at: None,
            approval: None,
            set: None,
            steps: None,
        }
    }

    #[test]
    fn first_background_permission_is_announced_even_if_work_started_in_front() {
        let mut seen = Track::default();
        seen.foreground(HashSet::new());
        let a = card("A");
        let b = card("B");
        let both = [a.clone(), b.clone()];
        assert_eq!(
            seen.background(ThreadStatus::Waiting, &both, 2),
            vec![Some(&a), Some(&b)]
        );
        seen.foreground(HashSet::from(["A".into(), "B".into()]));
        assert!(seen.background(ThreadStatus::Waiting, &both, 3).is_empty());
    }

    #[test]
    fn second_permission_does_not_need_a_status_change_or_resurface_the_first_one() {
        let mut seen = Track::default();
        let a = card("A");
        let b = card("B");
        let both = [a.clone(), b.clone()];
        assert!(seen.background(ThreadStatus::Running, &[], 1).is_empty());
        assert_eq!(
            seen.background(ThreadStatus::Waiting, std::slice::from_ref(&a), 2),
            vec![Some(&a)]
        );
        assert_eq!(
            seen.background(ThreadStatus::Waiting, &both, 3),
            vec![Some(&b)]
        );
        assert!(seen.background(ThreadStatus::Waiting, &both, 3).is_empty());
        assert!(
            seen.background(ThreadStatus::Waiting, std::slice::from_ref(&b), 4)
                .is_empty()
        );
        assert!(seen.background(ThreadStatus::Waiting, &both, 3).is_empty());
        assert!(seen.background(ThreadStatus::Waiting, &[b], 5).is_empty());
        assert_eq!(seen.background(ThreadStatus::Idle, &[], 6), vec![None]);
        assert!(seen.background(ThreadStatus::Idle, &[], 6).is_empty());
    }
}
