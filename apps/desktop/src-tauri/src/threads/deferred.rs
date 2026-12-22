//! Keep a follow-up in its original thread when a different turn owns the checkout.
//! Only the process that received Send may release this particular queue revision.
use super::*;

#[derive(Default)]
pub(super) struct Deferred {
    order: Mutex<Vec<(String, u32)>>,
    changed: tokio::sync::Notify,
}

impl Deferred {
    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<(String, u32)>> {
        self.order
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(super) fn any(&self) -> bool {
        !self.lock().is_empty()
    }

    pub(super) fn contains(&self, id: &str) -> bool {
        self.lock().iter().any(|(key, _)| key == id)
    }

    pub(super) fn remove(&self, id: &str) {
        self.lock().retain(|(key, _)| key != id);
    }

    pub(super) fn wake(&self) {
        if self.any() {
            self.changed.notify_one();
        }
    }
}

impl Threads {
    // All callers hold admission through the claim and schedule. A queued
    // thread consumes no slot and never changes folders or provider sessions.
    fn ready_to_send(&self, id: &str) -> Result<bool, String> {
        let deps = self.deps();
        let meta = deps.store().meta(id).map_err(|e| e.to_string())?;
        if meta.archived {
            return Err("This thread was archived.".into());
        }
        let directories = match self.occupied(Some(id), &deps) {
            Err(_) => return Ok(false),
            Ok(None) => return Ok(true),
            Ok(Some(directories)) => directories,
        };
        let Some(project) = meta.project else {
            return Ok(true);
        };
        let paths = directories.iter().map(PathBuf::as_path).collect::<Vec<_>>();
        harness_core::worktree::checkout_in_use(std::path::Path::new(&project), &paths)
            .map(|busy| !busy)
    }

    pub(super) fn defer_if_busy(
        &self,
        id: &str,
        text: &str,
        attachments: &[MediaFile],
    ) -> Result<bool, String> {
        let pending = self
            .deferred
            .lock()
            .iter()
            .find(|(key, _)| key == id)
            .map(|(_, rev)| *rev);
        if pending.is_none() && self.ready_to_send(id)? {
            return Ok(false);
        }
        let revision = self.queued.change(id, |q| {
            if !q.claimed.is_empty()
                || !q.steering.is_empty()
                || (!q.pending.is_empty() && pending != Some(q.revision))
            {
                return Err::<u32, String>("Review the waiting messages first.".into());
            }
            Queues::check_limits(q)?;
            let revision = q
                .revision
                .checked_add(1)
                .ok_or("Queue revision exhausted")?;
            q.pending.push(Queued {
                text: text.into(),
                attachments: attachments.to_vec(),
                legacy_limits: None,
            });
            q.last_submitted_at = Some(harness_core::clock::now_utc());
            Ok(revision)
        })??;
        {
            let mut list = self.deferred.lock();
            if let Some(row) = list.iter_mut().find(|(key, _)| key == id) {
                row.1 = revision;
            } else {
                list.push((id.into(), revision));
            }
        }
        // This explicit send supersedes a stop from a previous turn. A later
        // stop still withdraws the queue or changes its revision.
        if let Some(active) = self.controls(id) {
            active.stopped.store(false, Ordering::SeqCst);
        }
        self.deferred.wake();
        if let Some(notify) = self.deps().notify {
            notify(id);
        }
        Ok(true)
    }

    async fn dispatch_one(&self, id: &str, revision: u32) -> Result<bool, String> {
        self.check_hold(id)?;
        let (texts, current) = self.queued.snapshot(id)?;
        if revision != current || texts.is_empty() {
            return Ok(true);
        }
        if !self.ready_to_send(id)? {
            return Ok(false);
        }
        let controls = self.activate(id).await?;
        if controls.active() || controls.hub.on_hold() || controls.stopped.load(Ordering::SeqCst) {
            return Ok(true);
        }
        let batch = self.queued.change(id, |q| {
            if q.revision == revision && Queues::check_limits(q).is_ok() {
                Queues::claim(q)
            } else {
                Vec::new()
            }
        })?;
        if !batch.is_empty() {
            self.schedule(controls, batch);
        }
        Ok(true)
    }

    pub(super) async fn dispatch_waiting(&self) {
        let _admission = self.admission.lock().await;
        let pending = self.deferred.lock().clone();
        for (id, revision) in pending {
            match self.dispatch_one(&id, revision).await {
                Ok(false) => continue,
                Ok(true) => {}
                Err(error) => {
                    harness_core::log::note(format!("Message left for manual delivery: {error}"))
                }
            }
            self.deferred.remove(&id);
            if let Some(notify) = self.deps().notify {
                notify(&id);
            }
        }
    }

    pub(super) fn watch_checkout(self: &Arc<Self>) {
        let threads = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                threads.deferred.changed.notified().await;
                threads.dispatch_waiting().await;
            }
        });
    }

    /// Whether Harness may send the thread a message of its own. It never interrupts a turn,
    /// lifts a pause or jumps ahead of messages the user has waiting.
    pub(crate) fn can_wake(&self, id: &str) -> bool {
        !self.running(id)
            && !self.deferred.contains(id)
            && self.check_hold(id).is_ok()
            && self.queued.check_idle(id).is_ok()
            && self
                .deps()
                .store()
                .meta(id)
                .is_ok_and(|meta| !meta.archived)
    }

    pub(crate) fn is_gone(&self, id: &str) -> bool {
        matches!(
            self.deps().store().meta(id),
            Err(harness_core::ledger::LedgerError::NoThread(_))
        )
    }

    /// Sends `text` to an idle thread. `claim` runs first, under the same lock, and records that
    /// the text is on its way. False when the thread is not free or the claim no longer holds.
    pub(crate) async fn wake(
        &self,
        id: &str,
        text: String,
        claim: impl FnOnce() -> Result<bool, String>,
    ) -> Result<bool, String> {
        let _admission = self.admission.lock().await;
        if !self.can_wake(id) || !claim()? {
            return Ok(false);
        }
        if !self.defer_if_busy(id, &text, &[])? {
            let controls = self.activate(id).await?;
            self.run_turn_with(controls, text, Vec::new())?;
        }
        Ok(true)
    }
}
