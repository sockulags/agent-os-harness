//! The Slides add-on in the window: its files, and the looks the user has saved.
use harness_contracts::SlideStyle;
use harness_core::addons::slides::{self, style};

use crate::threads::{Shared, off_thread};

#[tauri::command]
pub async fn thread_presentation(
    threads: Shared<'_>,
    id: String,
    path: String,
) -> Result<String, String> {
    let store = threads.deps().store();
    off_thread(move || slides::presentation(&store, &id, &path)).await
}

#[tauri::command]
pub async fn create_thread_slides(
    threads: Shared<'_>,
    id: String,
    path: String,
    text: String,
) -> Result<String, String> {
    let store = threads.deps().store();
    off_thread(move || slides::create(&store, &id, &path, &text)).await
}

fn home() -> Result<std::path::PathBuf, String> {
    harness_core::paths::harness_home().ok_or_else(|| "Squad has no folder for its data.".into())
}

#[tauri::command]
pub async fn slide_styles() -> Result<Vec<SlideStyle>, String> {
    off_thread(|| style::list(&home()?)).await
}

/// Saves the look of a deck in the thread's folder. Answers with the style that had the name before.
#[tauri::command]
pub async fn save_slide_style(
    threads: Shared<'_>,
    id: String,
    path: String,
    name: String,
    replace: bool,
) -> Result<Option<String>, String> {
    let store = threads.deps().store();
    off_thread(move || style::save(&store, &id, &home()?, &path, &name, replace)).await
}

/// Without `text` the style goes away. Answers with the text it had before.
#[tauri::command]
pub async fn set_slide_style(name: String, text: Option<String>) -> Result<Option<String>, String> {
    off_thread(move || style::set(&home()?, &name, text.as_deref())).await
}

#[tauri::command]
pub async fn rename_slide_style(name: String, to: String) -> Result<(), String> {
    off_thread(move || style::rename(&home()?, &name, &to)).await
}
