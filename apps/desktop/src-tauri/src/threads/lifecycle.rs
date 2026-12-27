//! Naming, pinning, archiving, restoring and deleting a thread.
use super::*;
use harness_core::storage::copies;

pub(super) fn change_meta(
    threads: &Threads,
    id: &str,
    change: impl FnOnce(&mut ThreadMeta),
) -> Result<(), String> {
    let deps = threads.deps();
    deps.store()
        .update_meta(id, change)
        .map_err(|error| error.to_string())?;
    if let Some(notify) = &deps.notify {
        notify(id);
    }
    Ok(())
}

/// Spec 61: a new title from the sidebar.
#[tauri::command(async)]
pub fn rename_thread(threads: Shared<'_>, id: String, title: String) -> Result<(), String> {
    let title = title.trim().to_owned();
    if title.is_empty() {
        return Err("a thread needs a title".into());
    }
    change_meta(&threads, &id, |meta| meta.title = title)
}

#[tauri::command(async)]
pub fn pin_thread(threads: Shared<'_>, id: String, pinned: bool) -> Result<(), String> {
    change_meta(&threads, &id, |meta| meta.pinned = pinned)
}

/// Spec 61: takes a thread out of the sidebar. A running thread is stopped first. Its working
/// copy stays until the next start, so the archive can be undone.
#[tauri::command(async)]
pub fn archive_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    if threads.is_chat(&id) {
        return threads.archive_project(&id);
    }
    if threads.running(&id) {
        return Err("stop the thread before you archive it".into());
    }
    threads.queued.check_idle(&id)?;
    change_meta(&threads, &id, |meta| meta.archived = true)
}

/// Puts an archived thread back in the sidebar.
#[tauri::command(async)]
pub fn restore_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    if threads.is_chat(&id) {
        return threads.restore_project(&id);
    }
    change_meta(&threads, &id, |meta| meta.archived = false)
}

/// Every adapter a provider runs or can go back to.
fn used_adapters(threads: &Threads) -> Vec<ProviderDefinition> {
    let catalog = threads
        .catalog
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    catalog
        .targets
        .iter()
        .flat_map(|target| catalog.versions.kept(target))
        .collect()
}

#[tauri::command(async)]
pub fn storage(threads: Shared<'_>) -> Result<harness_contracts::StorageUse, String> {
    harness_core::storage::usage(&threads.deps().home, &used_adapters(&threads))
}

/// Runs disk work away from the window's own threads.
async fn on_disk<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

/// An idle agent keeps its working folder open, which stops the folder from going.
async fn close_session(threads: &Threads, id: &str) {
    let open = threads.sessions().remove(id);
    if let Some(open) = open
        && let Some(session) = open.session.lock().await.take()
    {
        session.close().await;
    }
}

async fn close_archived(threads: &Threads) -> Result<(), String> {
    let known = threads
        .deps()
        .store()
        .list()
        .map_err(|error| error.to_string())?;
    for meta in known.iter().filter(|meta| meta.archived) {
        if !threads.running(&meta.id) {
            close_session(threads, &meta.id).await;
        }
    }
    Ok(())
}

fn settled(problems: Vec<String>) -> Result<(), String> {
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.join("\n"))
    }
}

/// Deletes an archived thread for good, after the user confirmed it.
#[tauri::command]
pub async fn delete_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    let threads = Arc::clone(threads.inner());
    let home = threads.deps().home.clone();
    {
        let _admission = threads.admission.lock().await;
        if threads.running(&id) {
            return Err("Stop the thread before deleting it.".into());
        }
        let archived = threads
            .deps()
            .store()
            .meta(&id)
            .is_ok_and(|meta| meta.archived);
        if archived {
            close_session(&threads, &id).await;
        }
        let home = home.clone();
        let threads = Arc::clone(&threads);
        on_disk(move || {
            if archived {
                copies::retire_for(&home, &id)?;
            }
            harness_core::storage::delete_thread(&home, &id)?;
            rows::saved::forget(&threads, &id);
            Ok(())
        })
        .await?;
    }
    // Starts need not wait for a large folder to go.
    settled(on_disk(move || copies::delete_retired(&home)).await?)
}

/// Removes everything that can be made again: finished threads' copies, their build output and
/// unused provider versions.
#[tauri::command]
pub async fn free_space(threads: Shared<'_>) -> Result<(), String> {
    let threads = Arc::clone(threads.inner());
    let home = threads.deps().home.clone();
    let mut problems = {
        let _admission = threads.admission.lock().await;
        close_archived(&threads).await?;
        let home = home.clone();
        on_disk(move || copies::retire_archived(&home, true)).await?
    };
    problems.extend(on_disk(move || copies::delete_retired(&home)).await?);
    if let Err(problem) = remove_unused_adapters(threads).await {
        problems.push(problem);
    }
    settled(problems)
}

/// Removes one working copy the user chose.
#[tauri::command]
pub async fn remove_copy(threads: Shared<'_>, path: String) -> Result<(), String> {
    let threads = Arc::clone(threads.inner());
    let home = threads.deps().home.clone();
    {
        let _admission = threads.admission.lock().await;
        close_archived(&threads).await?;
        let home = home.clone();
        on_disk(move || copies::retire_chosen(&home, &path)).await?;
    }
    settled(on_disk(move || copies::delete_retired(&home)).await?)
}

/// What would be lost with a working copy.
#[tauri::command(async)]
pub fn copy_changes(
    threads: Shared<'_>,
    path: String,
) -> Result<harness_contracts::CopyChanges, String> {
    copies::changes(&threads.deps().home, &path)
}

async fn remove_unused_adapters(threads: Arc<Threads>) -> Result<(), String> {
    let _probing = threads.probing.lock().await;
    let used = used_adapters(&threads);
    let home = threads.deps().home.clone();
    if harness_core::storage::unused_adapters(&home, &used).is_empty() {
        return Ok(());
    }
    if threads.has_work() {
        return Err("Unused provider versions stay until running threads finish. One may use an older version.".into());
    }
    on_disk(move || harness_core::storage::remove_unused_adapters(&home, &used)).await
}

/// Removes the working copies of threads archived before this start.
pub(super) fn sweep_copies(threads: &Threads) {
    copies::sweep(&threads.deps().home);
}
