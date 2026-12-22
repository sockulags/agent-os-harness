use super::*;

/// Starts the thread service; the app runs without threads if it cannot.
pub fn install(app: &tauri::App, settings: Settings) {
    let handle = app.handle().clone();
    match tauri::async_runtime::block_on(Threads::start(handle, settings)) {
        Ok(threads) => {
            threads.watch_idle();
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
    pub(crate) fn capacity_changed(&self) {
        self.deferred.wake();
    }

    /// Keep new submissions out until the installer has taken over.
    pub(crate) async fn idle_for_update(&self) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
        let guard = self.admission.lock().await;
        if self.has_work() {
            return Err("Work is still running or queued. Wait for threads and background agents to finish before restarting. You can change parallel limits without restarting.".into());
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
