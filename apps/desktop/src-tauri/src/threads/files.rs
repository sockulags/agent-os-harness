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

/// Adds a new file and lets the user open it from the window.
async fn add(
    threads: &Shared<'_>,
    allowed: &crate::media::Allowed,
    id: String,
    path: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let store = threads.deps().store();
    let (folder, added) = off_thread(move || {
        let added = thread_files::add_media(&store, &id, &path, &bytes)?;
        let meta = store.meta(&id).map_err(|error| error.to_string())?;
        Ok((meta.project, added))
    })
    .await?;
    if let Some(folder) = folder {
        allowed.grant(std::path::Path::new(&folder).join(&added));
    }
    Ok(added)
}

/// `data` is base64. Answers with the path the file got.
#[tauri::command]
pub async fn add_thread_media(
    threads: Shared<'_>,
    allowed: State<'_, crate::media::Allowed>,
    id: String,
    path: String,
    data: String,
) -> Result<String, String> {
    use base64::Engine;
    let bytes = off_thread(move || {
        base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|error| error.to_string())
    })
    .await?;
    add(&threads, &allowed, id, path, bytes).await
}

/// Saves the slides that the window has laid out for print. Answers with the path the file got.
#[tauri::command]
pub async fn save_slides_pdf(
    window: tauri::WebviewWindow,
    threads: Shared<'_>,
    allowed: State<'_, crate::media::Allowed>,
    id: String,
    path: String,
) -> Result<String, String> {
    let file = std::env::temp_dir().join(format!("squad-slides-{}.pdf", std::process::id()));
    let printed = crate::print::pdf(&window, &file).await;
    let bytes = off_thread(move || {
        let bytes = std::fs::read(&file).map_err(|error| error.to_string());
        let _ = std::fs::remove_file(&file);
        bytes
    })
    .await;
    printed?;
    add(&threads, &allowed, id, path, bytes?).await
}
