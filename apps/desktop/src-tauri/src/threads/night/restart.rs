use super::*;
use harness_contracts::{ThreadEvent, WaitingNight};

impl Night {
    pub(in crate::threads) fn saved(&self) -> WaitingNight {
        WaitingNight {
            reserve: self.reserve,
            stop: self.stop.map(|at| at.timestamp_millis()),
        }
    }
}

fn strictest(policies: impl Iterator<Item = WaitingNight>) -> Option<WaitingNight> {
    policies.reduce(|a, b| WaitingNight {
        stop: a.stop.into_iter().chain(b.stop).min(),
        reserve: a.reserve.max(b.reserve),
    })
}

impl Controls {
    pub(in crate::threads) fn waiting_policy(
        &self,
        requested: Option<&Night>,
    ) -> Option<WaitingNight> {
        let current = self
            .night
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        strictest(current.into_iter().chain(requested.map(Night::saved)))
    }

    pub(super) fn apply_policy(&self, policy: &mut Option<Night>, batch: &[Queued]) {
        let saved = strictest(
            policy
                .as_ref()
                .map(Night::saved)
                .into_iter()
                .chain(batch.iter().filter_map(|m| m.night.clone())),
        );
        *policy = saved.as_ref().map(|request| Night {
            reserve: request.reserve,
            stop: request.stop.map(|ms| {
                Local
                    .timestamp_millis_opt(ms)
                    .single()
                    .unwrap_or_else(Local::now)
            }),
        });
        self.workers
            .set_quota_reserve(saved.as_ref().map_or(0, |p| p.reserve));
        *self
            .night
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = saved;
    }
}

fn completed_turn(entries: &[harness_contracts::LedgerEntry]) -> bool {
    matches!(entries.last(), Some(entry) if entry.worker.is_none()
        && matches!(&entry.event,ThreadEvent::TurnEnded {stop_reason} if stop_reason=="end_turn"))
}

impl Threads {
    pub(in crate::threads) async fn recover_waiting(self: Arc<Self>) {
        let Ok(all) = self.deps().store().list() else {
            return;
        };
        for thread in all.into_iter().filter(|t| !t.archived) {
            let _ = self.recover_one(&thread.id).await;
        }
    }

    pub(in crate::threads) async fn recover_one(&self, id: &str) -> Result<bool, String> {
        if !self.queued.has_night(id)? {
            return Ok(false);
        }
        let _admission = self.admission.lock().await;
        if self.controls(id).is_some() {
            return Ok(false);
        }
        self.check_hold(id)?;
        self.admit_existing(id)?;
        let deps = self.deps();
        // Another process may have advanced the ledger since the startup scan.
        let session = ThreadSession::open_owned(deps.clone(), id).map_err(|e| e.to_string())?;
        let view = session.view().map_err(|e| e.to_string())?;
        let entries = deps.store().entries(id).map_err(|e| e.to_string())?;
        if view.meta.archived
            || view.run.user_paused == Some(true)
            || view.run.paused
            || view.run.interrupted == Some(true)
            || view.run.blocked.is_some()
            || view.workers.iter().any(|w| !w.state.finished())
            || !completed_turn(&entries)
            || sidebar::row(view.meta, &entries, view.run.plan_revision, false, "").status
                != ThreadStatus::Done
        {
            return Ok(false);
        }
        let pending = self.queued.claim_night(id)?;
        if pending.is_empty() {
            return Ok(false);
        }
        let controls = self.adopt(session).await;
        self.schedule(controls, Some(pending), None);
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_clean_main_turn_can_release_an_unsent_assignment() {
        let mut entry = harness_contracts::LedgerEntry {
            seq: 1,
            at: String::new(),
            worker: None,
            event: ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        };
        assert!(!completed_turn(&[]));
        assert!(completed_turn(std::slice::from_ref(&entry)));
        entry.worker = Some("w1".into());
        assert!(!completed_turn(std::slice::from_ref(&entry)));
        entry.worker = None;
        entry.event = ThreadEvent::TurnEnded {
            stop_reason: "cancelled".into(),
        };
        assert!(!completed_turn(&[entry]));
    }

    #[test]
    fn a_followup_never_extends_a_saved_deadline() {
        let policy = strictest(
            [
                WaitingNight {
                    reserve: 20,
                    stop: Some(10),
                },
                WaitingNight {
                    reserve: 30,
                    stop: Some(40),
                },
            ]
            .into_iter(),
        )
        .unwrap();
        assert_eq!((policy.reserve, policy.stop), (30, Some(10)));
        let values = [None, Some(420), Some(99), None];
        assert_eq!(
            strictest(
                values
                    .into_iter()
                    .map(|stop| WaitingNight { reserve: 0, stop })
            )
            .unwrap()
            .stop,
            Some(99)
        );
    }
}
