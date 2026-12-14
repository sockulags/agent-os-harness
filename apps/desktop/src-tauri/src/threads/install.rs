use super::*;

/// Starts the thread service; the app runs without threads if it cannot.
pub fn install(app: &tauri::App, settings: Settings) {
    let handle = app.handle().clone();
    match tauri::async_runtime::block_on(Threads::start(handle, settings)) {
        Ok(threads) => {
            threads.watch_idle();
            threads.watch_clock(app.handle().clone());
            app.manage(threads.clone());
            tauri::async_runtime::spawn(threads.recover_waiting());
        }
        Err(error) => eprintln!("threads are unavailable: {error}"),
    }
}

#[cfg(windows)]
impl Threads {
    pub(crate) fn has_work(&self) -> bool {
        self.all().iter().any(|controls| controls.active())
    }
}
