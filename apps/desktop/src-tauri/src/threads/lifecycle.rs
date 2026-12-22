//! Naming, pinning, archiving, restoring and deleting a thread.
use super::*;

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
    if threads.running(&id) {
        return Err("stop the thread before you archive it".into());
    }
    threads.queued.check_idle(&id)?;
    change_meta(&threads, &id, |meta| meta.archived = true)
}

/// Puts an archived thread back in the sidebar.
#[tauri::command(async)]
pub fn restore_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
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

/// Deletes an archived thread for good, after the user confirmed it.
#[tauri::command]
pub async fn delete_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    let threads = Arc::clone(threads.inner());
    let _admission = threads.admission.lock().await;
    if threads.running(&id) {
        return Err("Stop the thread before deleting it.".into());
    }
    let open = threads.sessions().remove(&id);
    if let Some(open) = open
        && let Some(session) = open.session.lock().await.take()
    {
        session.close().await;
    }
    let owner = Arc::clone(&threads);
    tauri::async_runtime::spawn_blocking(move || {
        release_copy(&owner, &id);
        harness_core::storage::delete_thread(&owner.deps().home, &id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn remove_unused_adapters(threads: Shared<'_>) -> Result<(), String> {
    let threads = Arc::clone(threads.inner());
    let _probing = threads.probing.lock().await;
    if threads.has_work() {
        return Err("Wait for running threads to finish. One may use an older adapter.".into());
    }
    let owner = Arc::clone(&threads);
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::storage::remove_unused_adapters(&owner.deps().home, &used_adapters(&owner))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Removes the working copies of threads archived before this start.
pub(super) fn sweep_copies(threads: &Threads) {
    let archived = threads.deps().store().list().unwrap_or_default();
    for meta in archived.into_iter().filter(|meta| meta.archived) {
        release_copy(threads, &meta.id);
    }
}

/// A parallel thread's own copy goes with the thread when nothing in it can be lost.
fn release_copy(threads: &Threads, id: &str) {
    let store = threads.deps().store();
    let Some(folder) = store
        .meta(id)
        .ok()
        .filter(|meta| meta.archived)
        .and_then(|meta| meta.project)
    else {
        return;
    };
    let Some(root) = harness_core::worktree::thread_root(std::path::Path::new(&folder)) else {
        return;
    };
    let shared = store.list().unwrap_or_default().iter().any(|other| {
        other.id != id
            && !other.archived
            && other
                .project
                .as_deref()
                .is_some_and(|path| std::path::Path::new(path).starts_with(root))
    });
    if !shared {
        let _ = harness_core::worktree::release_thread_copy(std::path::Path::new(&folder));
    }
}
