use super::*;
use harness_contracts::{HistoryWindow, ThreadUpdate};

#[tauri::command]
pub async fn thread_view(
    threads: Shared<'_>,
    allowed: State<'_, crate::media::Allowed>,
    renders: State<'_, crate::render::Allowed>,
    id: String,
    previous: Option<u32>,
    history: Option<HistoryWindow>,
) -> Result<ThreadUpdate, String> {
    let owner = Arc::clone(threads.inner());
    let view = tauri::async_runtime::spawn_blocking(move || {
        read_view(&owner, id).map(|view| with_current_title(&owner, view))
    })
    .await
    .map_err(|error| error.to_string())??;
    // Spec 68: the app serves exactly the files the view names.
    allowed.allow_view(&view);
    renders.allow_view(&view);
    let mut cache = threads
        .history
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    Ok(cache.update(previous, history.as_ref(), view))
}

/// Catch up a listener attached after the turn's first event without replaying the ledger.
#[tauri::command]
pub fn thread_live(threads: Shared<'_>, id: String) -> Option<LiveText> {
    let controls = threads.controls(&id)?;
    if !controls.busy() {
        return None;
    }
    session::live_words(&controls.words)
}
