//! The system's own dialogs for choosing files and folders. They exist only on Windows.

use std::path::PathBuf;

#[cfg(windows)]
#[tauri::command]
pub async fn choose_project(
    window: tauri::WebviewWindow,
) -> Result<Option<harness_contracts::FolderEntry>, String> {
    Ok(
        choose(move || rfd::FileDialog::new().set_parent(&window).pick_folder())
            .await?
            .map(|path| harness_core::folders::entry(&path)),
    )
}

#[cfg(windows)]
async fn choose(
    dialog: impl FnOnce() -> Option<PathBuf> + Send + 'static,
) -> Result<Option<PathBuf>, String> {
    tauri::async_runtime::spawn_blocking(dialog)
        .await
        .map_err(|error| error.to_string())
}

/// Where to save a zip file. Windows asks before an existing one is replaced.
#[cfg(windows)]
pub async fn save_zip(
    window: tauri::WebviewWindow,
    name: String,
) -> Result<Option<PathBuf>, String> {
    choose(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .add_filter("Zip file", &["zip"])
            .set_file_name(name)
            .save_file()
    })
    .await
}

#[cfg(windows)]
pub async fn open_zip(window: tauri::WebviewWindow) -> Result<Option<PathBuf>, String> {
    choose(move || {
        rfd::FileDialog::new()
            .set_parent(&window)
            .add_filter("Zip file", &["zip"])
            .pick_file()
    })
    .await
}

#[cfg(not(windows))]
const NO_DIALOG: &str = "Harness can choose files only on Windows.";

#[cfg(not(windows))]
pub async fn save_zip(_: tauri::WebviewWindow, _: String) -> Result<Option<PathBuf>, String> {
    Err(NO_DIALOG.into())
}

#[cfg(not(windows))]
pub async fn open_zip(_: tauri::WebviewWindow) -> Result<Option<PathBuf>, String> {
    Err(NO_DIALOG.into())
}
