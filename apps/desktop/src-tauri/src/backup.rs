//! Saving a backup and bringing one in, from Settings → System on the computer.

use std::sync::{Arc, Mutex};

use harness_contracts::{BackupCheck, BackupSaved, ImportChoices, ImportDone, ImportPreview};
use harness_core::{backup, paths};
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::automations::Desk;
use crate::dialogs;
use crate::threads::Threads;

/// The checked backup that waits for the user's choices.
#[derive(Clone, Default)]
pub struct Opened(Arc<Mutex<Option<backup::Staged>>>);

impl Opened {
    fn swap(&self, next: Option<backup::Staged>) -> Option<backup::Staged> {
        std::mem::replace(
            &mut *self
                .0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
            next,
        )
    }
}

/// Removes what an import left when Harness was closed in the middle of it.
pub fn install(app: &tauri::App) {
    app.manage(Opened::default());
    if let Some(home) = paths::harness_home() {
        tauri::async_runtime::spawn_blocking(move || backup::clean(&home));
    }
}

/// Files are read and written away from the threads that answer the window.
async fn on_disk<T: Send + 'static>(
    work: impl FnOnce(&std::path::Path) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let home = paths::harness_home().ok_or("Harness has no folder for its data.")?;
    tauri::async_runtime::spawn_blocking(move || work(&home))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn check_backup() -> Result<BackupCheck, String> {
    on_disk(backup::check).await
}

/// None when the user closed the dialog.
#[tauri::command]
pub async fn export_backup(window: WebviewWindow) -> Result<Option<BackupSaved>, String> {
    let today = harness_core::clock::now_utc();
    let name = format!("harness-backup-{}.zip", &today[..10]);
    let Some(target) = dialogs::save_zip(window, name).await? else {
        return Ok(None);
    };
    on_disk(move |home| backup::export(home, &target))
        .await
        .map(Some)
}

/// Checks the chosen backup. Nothing changes before `import_backup`.
#[tauri::command]
pub async fn open_backup(
    window: WebviewWindow,
    opened: State<'_, Opened>,
) -> Result<Option<ImportPreview>, String> {
    let Some(file) = dialogs::open_zip(window).await? else {
        return Ok(None);
    };
    let opened = opened.inner().clone();
    on_disk(move |home| {
        drop(opened.swap(None));
        let (staged, preview) = backup::open(home, &file)?;
        opened.swap(Some(staged));
        Ok(Some(preview))
    })
    .await
}

#[tauri::command]
pub async fn cancel_import(opened: State<'_, Opened>) -> Result<(), String> {
    let opened = opened.inner().clone();
    on_disk(move |_| {
        drop(opened.swap(None));
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn import_backup(
    app: AppHandle,
    opened: State<'_, Opened>,
    threads: State<'_, Arc<Threads>>,
    desk: State<'_, Arc<Desk>>,
    choices: ImportChoices,
) -> Result<ImportDone, String> {
    // No thread can start before everything is in place.
    let _idle = threads
        .idle("Work is still running or queued. Wait for threads and background agents to finish, then import.")
        .await?;
    let staged = opened
        .swap(None)
        .ok_or("Choose the backup again. It is no longer open.")?;
    let desk = Arc::clone(&desk);
    let done = on_disk(move |home| {
        backup::apply(home, staged, choices, |edit| desk.import(edit)).map_err(|error| {
            format!("{error} The import stopped. Your own data is still here. Import the same backup again to finish.")
        })
    })
    .await;
    // Also after a stop, since some of it may have arrived.
    threads.capacity_changed();
    crate::automations::announce(&app);
    done
}
