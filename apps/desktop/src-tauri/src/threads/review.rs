//! What a thread changed: checkpoints, conflicts, memory, evidence and its review.
use super::*;

#[tauri::command]
pub async fn checkpoints(
    threads: Shared<'_>,
    id: String,
    action: harness_contracts::CheckpointAction,
) -> Result<harness_contracts::CheckpointView, String> {
    use harness_contracts::CheckpointAction;
    let writing = matches!(
        action,
        CheckpointAction::Save | CheckpointAction::Restore { .. }
    );
    let _admission = if writing {
        Some(threads.admission.lock().await)
    } else {
        None
    };
    let active = if writing {
        threads
            .all()
            .into_iter()
            .filter(|c| c.active())
            .map(|c| c.directory.clone())
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    if writing && threads.running(&id) {
        return Err("Pause the thread before changing checkpoints.".into());
    }
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = deps.store().meta(&id).map_err(|e| e.to_string())?;
        let root = PathBuf::from(meta.project.ok_or("This thread has no project.")?);
        harness_core::checkpoints::handle(&deps.home, &root, &id, &active, action)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn conflicts(
    threads: Shared<'_>,
) -> Result<Vec<harness_contracts::PathConflict>, String> {
    let active = threads
        .all()
        .into_iter()
        .filter(|c| c.active())
        .collect::<Vec<_>>();
    let store = threads.deps().store();
    tauri::async_runtime::spawn_blocking(move || {
        let mut projects = Vec::new();
        for control in active {
            let meta = store.meta(&control.id).map_err(|e| e.to_string())?;
            if meta.project.is_some() {
                projects.extend(control.workers.conflict_checkouts(
                    control.hub.state(),
                    harness_contracts::ConflictThread {
                        id: meta.id,
                        title: meta.title,
                    },
                ));
            }
        }
        harness_core::review::conflicts(projects)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn project_memory(
    threads: Shared<'_>,
    id: String,
    change: Option<harness_contracts::MemoryChange>,
) -> Result<harness_contracts::ProjectMemory, String> {
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = deps.store().meta(&id).map_err(|error| error.to_string())?;
        let project = PathBuf::from(meta.project.ok_or("This thread has no project.")?);
        match change {
            Some(change) => harness_core::memory::change(&deps.home, &project, &id, change),
            None => harness_core::memory::read(&deps.home, &project),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn review_artifact(
    threads: Shared<'_>,
    id: String,
    run: String,
    path: String,
) -> Result<harness_contracts::ArtifactPreview, String> {
    let deps = threads.deps();
    let live = threads.controls(&id).map(|controls| controls.hub.state());
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::review::review_artifact(&deps.store(), &id, live, &run, &path)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn thread_review(
    threads: Shared<'_>,
    id: String,
) -> Result<harness_contracts::ThreadReview, String> {
    let deps = threads.deps();
    let live = threads.controls(&id).map(|controls| controls.hub.state());
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::review::thread_review(&deps.store(), &id, live)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn thread_changes(
    threads: Shared<'_>,
    id: String,
    base: Option<String>,
) -> Result<harness_contracts::ChangeList, String> {
    let deps = threads.deps();
    let live = threads.controls(&id).map(|controls| controls.hub.state());
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::review::thread_changes(&deps.store(), &id, live, base.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn file_patch(
    threads: Shared<'_>,
    id: String,
    base: String,
    path: String,
    seen: Option<String>,
) -> Result<harness_contracts::FilePatch, String> {
    let store = threads.deps().store();
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::review::file_patch(&store, &id, &base, &path, seen.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn keep_seen(
    threads: Shared<'_>,
    id: String,
    base: String,
    path: String,
    stamp: String,
) -> Result<(), String> {
    let store = threads.deps().store();
    tauri::async_runtime::spawn_blocking(move || {
        harness_core::review::keep_seen(&store, &id, &base, &path, &stamp)
    })
    .await
    .map_err(|error| error.to_string())?
}
