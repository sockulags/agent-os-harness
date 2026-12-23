use super::*;

/// Starts the thread service; the app runs without threads if it cannot.
pub fn install(app: &tauri::App, settings: Settings) {
    let handle = app.handle().clone();
    match tauri::async_runtime::block_on(Threads::start(handle, settings)) {
        Ok(threads) => {
            threads.watch_idle();
            threads.watch_background();
            threads.watch_checkout();
            threads.watch_clock(app.handle().clone());
            app.manage(threads.clone());
            tauri::async_runtime::spawn_blocking(move || lifecycle::sweep_copies(&threads));
        }
        Err(error) => app
            .state::<crate::health::Health>()
            .report(format!("Threads are unavailable: {error}")),
    }
}

impl Threads {
    /// Shows what agents do by themselves after background work, a few times a second.
    fn watch_background(self: &Arc<Self>) {
        let threads = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                session::ATTENTION.notified().await;
                tokio::time::sleep(Duration::from_millis(150)).await;
                for (id, text) in threads.attend_all().await {
                    let threads = Arc::clone(&threads);
                    tauri::async_runtime::spawn(async move {
                        match threads.wake(&id, text, || Ok(true)).await {
                            Ok(true) => {}
                            Ok(false) => harness_core::log::note(format!(
                                "Thread {id} lost background work and was not free to be told."
                            )),
                            Err(error) => harness_core::log::note(format!(
                                "Thread {id} lost background work and could not be told: {error}"
                            )),
                        }
                    });
                }
            }
        });
    }

    /// The threads that lost work, with the message for each.
    pub(super) async fn attend_all(&self) -> Vec<(String, String)> {
        let mut lost = Vec::new();
        for controls in self.all() {
            if !controls.canceller.unattended() {
                continue;
            }
            let Ok(mut slot) = controls.session.try_lock() else {
                // A turn holds the session. It reads the same events, or leaves them for later.
                session::ATTENTION.notify_one();
                continue;
            };
            let Some(session) = slot.as_mut() else {
                continue;
            };
            match session.attend().await {
                Ok(Some(text)) => lost.push((controls.id.clone(), text)),
                Ok(None) => {}
                Err(error) => harness_core::log::note(format!(
                    "Thread {} could not record background work: {error}",
                    controls.id
                )),
            }
        }
        lost
    }

    pub(crate) fn capacity_changed(&self) {
        self.deferred.wake();
    }

    /// Keep new submissions out until the installer has taken over.
    pub(crate) async fn idle_for_update(&self) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
        self.idle("Work is still running or queued. Wait for threads and background agents to finish before restarting. You can change parallel limits without restarting.").await
    }

    /// Nothing starts while the guard is held. `busy` says why not when work is under way.
    pub(crate) async fn idle(&self, busy: &str) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
        let guard = self.admission.lock().await;
        if self.has_work() {
            return Err(busy.into());
        }
        Ok(guard)
    }

    pub(crate) fn has_work(&self) -> bool {
        !self
            .preparing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .is_empty()
            || self.deferred.any()
            || self.all().iter().any(|controls| controls.active())
    }
}
