//! The files the user opens and edits beside a thread.
use super::*;
use harness_contracts::{FileSave, ThreadFile};
use harness_core::thread_files;

async fn off_thread<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn thread_files(threads: Shared<'_>, id: String) -> Result<Vec<String>, String> {
    let store = threads.deps().store();
    off_thread(move || thread_files::list(&store, &id)).await
}

#[tauri::command]
pub async fn read_thread_file(
    threads: Shared<'_>,
    id: String,
    path: String,
) -> Result<ThreadFile, String> {
    let store = threads.deps().store();
    off_thread(move || thread_files::read(&store, &id, &path)).await
}

#[tauri::command]
pub async fn save_thread_file(
    threads: Shared<'_>,
    id: String,
    path: String,
    text: String,
    stamp: String,
) -> Result<FileSave, String> {
    let store = threads.deps().store();
    off_thread(move || thread_files::save(&store, &id, &path, &text, &stamp)).await
}

#[tauri::command]
pub async fn thread_picture(
    threads: Shared<'_>,
    id: String,
    path: String,
) -> Result<String, String> {
    let store = threads.deps().store();
    off_thread(move || thread_files::picture(&store, &id, &path)).await
}

#[tauri::command]
pub async fn thread_presentation(
    threads: Shared<'_>,
    id: String,
    path: String,
) -> Result<String, String> {
    let store = threads.deps().store();
    off_thread(move || thread_files::presentation(&store, &id, &path)).await
}

#[tauri::command]
pub async fn create_thread_slides(
    threads: Shared<'_>,
    id: String,
    path: String,
    text: String,
) -> Result<String, String> {
    let store = threads.deps().store();
    off_thread(move || thread_files::create_slides(&store, &id, &path, &text)).await
}

/// `data` is base64. Answers with the path the file got.
#[tauri::command]
pub async fn add_thread_media(
    threads: Shared<'_>,
    id: String,
    path: String,
    data: String,
) -> Result<String, String> {
    use base64::Engine;
    let store = threads.deps().store();
    off_thread(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|error| error.to_string())?;
        thread_files::add_media(&store, &id, &path, &bytes)
    })
    .await
}
