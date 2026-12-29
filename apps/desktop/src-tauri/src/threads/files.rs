//! The files the user opens and edits beside a thread.
use super::*;
use harness_contracts::{FileSave, SlideStyles, ThreadFile};
use harness_core::{slide_style, thread_files};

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

fn home() -> Result<std::path::PathBuf, String> {
    harness_core::paths::harness_home().ok_or_else(|| "Squad has no folder for its data.".into())
}

#[tauri::command]
pub async fn slide_styles(threads: Shared<'_>, id: String) -> Result<SlideStyles, String> {
    let store = threads.deps().store();
    off_thread(move || slide_style::list(&store, &id, &home()?)).await
}

/// Without `text` the style goes away. Answers with the one before.
#[tauri::command]
pub async fn set_slide_style(
    threads: Shared<'_>,
    id: String,
    everywhere: bool,
    text: Option<String>,
) -> Result<Option<String>, String> {
    let store = threads.deps().store();
    off_thread(move || {
        if everywhere {
            slide_style::set(&home()?, text.as_deref())
        } else {
            slide_style::set_for_thread(&store, &id, text.as_deref())
        }
    })
    .await
}
