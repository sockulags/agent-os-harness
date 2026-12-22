use harness_contracts::ThreadHit;

/// Threads whose messages contain the words, for the sidebar's search.
#[tauri::command]
pub async fn search_threads(
    threads: super::super::Shared<'_>,
    words: String,
) -> Result<Vec<ThreadHit>, String> {
    let store = threads.deps().store();
    tauri::async_runtime::spawn_blocking(move || {
        store.search(&words).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}
