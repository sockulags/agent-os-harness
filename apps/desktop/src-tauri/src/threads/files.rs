//! The files the user opens and edits beside a thread.
use super::*;
use harness_contracts::{FileSave, SlideStyles, ThreadFile};
use harness_core::{slide_style, thread_files};

use crate::media::{Allowed, percent_decode};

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

/// Adds a new file. Answers with the thread's folder and the path the file got in it.
fn add(
    store: &harness_core::ledger::ThreadStore,
    id: &str,
    path: &str,
    bytes: &[u8],
) -> Result<(Option<String>, String), String> {
    let added = thread_files::add_media(store, id, path, bytes)?;
    let meta = store.meta(id).map_err(|error| error.to_string())?;
    Ok((meta.project, added))
}

/// Lets the user open what was added from the window.
fn opened(allowed: &Allowed, (folder, added): (Option<String>, String)) -> String {
    if let Some(folder) = folder {
        allowed.grant(std::path::Path::new(&folder).join(&added));
    }
    added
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

/// Saves the slides that the window has laid out for print. Answers with the path the file got.
#[tauri::command]
pub async fn save_slides_pdf(
    window: tauri::WebviewWindow,
    threads: Shared<'_>,
    allowed: State<'_, Allowed>,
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
    let bytes = bytes?;
    let store = threads.deps().store();
    let added = off_thread(move || add(&store, &id, &path, &bytes)).await?;
    Ok(opened(&allowed, added))
}

/// The body is the file, and the `name` header says `thread/path`, each URI-encoded. Answers
/// with the path the file got.
#[tauri::command(async)]
pub fn add_thread_file(
    request: tauri::ipc::Request<'_>,
    threads: Shared<'_>,
    allowed: State<'_, Allowed>,
) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The file came without its bytes.".into());
    };
    let place = request.headers().get("name").and_then(|name| {
        let (id, path) = name.to_str().ok()?.split_once('/')?;
        Some((percent_decode(id)?, percent_decode(path)?))
    });
    let (id, path) = place.ok_or("The file came without its name.")?;
    let added = add(&threads.deps().store(), &id, &path, bytes)?;
    Ok(opened(&allowed, added))
}

/// Lets the page play one film or sound from the thread's folder, and says where it lies.
#[tauri::command]
pub async fn thread_media(
    threads: Shared<'_>,
    allowed: tauri::State<'_, Allowed>,
    id: String,
    path: String,
) -> Result<String, String> {
    let store = threads.deps().store();
    let file = off_thread(move || thread_files::playable(&store, &id, &path)).await?;
    let name = file.to_str().ok_or("This file name cannot be read.")?;
    allowed.play(file.clone());
    Ok(name.to_owned())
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
