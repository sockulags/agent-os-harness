use super::*;
use harness_contracts::ThreadUpdate;

#[tauri::command]
pub async fn thread_view(
    threads: Shared<'_>,
    allowed: State<'_, crate::media::Allowed>,
    renders: State<'_, crate::render::Allowed>,
    id: String,
    previous: Option<u32>,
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
    let mut history = threads
        .history
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    Ok(history.update(previous, view))
}
