//! The user's hand on one worker: message, restart, stop and undo.
use super::*;

#[tauri::command]
pub async fn undo_builder(threads: Shared<'_>, id: String, worker: String) -> Result<(), String> {
    let controls = threads.controls(&id).ok_or("Pause this thread first.")?;
    let session = controls
        .session
        .try_lock()
        .map_err(|_| "Wait for the turn to stop.")?;
    let active = session
        .as_ref()
        .filter(|session| session.id() == id)
        .ok_or("Thread changed.")?;
    if !active.hub().on_hold() {
        return Err("Pause the thread before undoing an edit.".into());
    }
    let workers = active.workers().clone();
    let label = worker.clone();
    tauri::async_runtime::spawn_blocking(move || workers.undo_builder(&worker))
        .await
        .map_err(|error| error.to_string())??;
    active.hub().record(harness_contracts::ThreadEvent::ToolUse {
        tool: "undo_builder".into(),
        arguments: label,
        result: "You reversed the accepted edit. Repeat its checks before relying on any earlier result.".into(),
    });
    Ok(())
}

/// Spec 71: the user's words for one worker of the open thread.
#[tauri::command]
pub fn message_worker(
    threads: Shared<'_>,
    id: String,
    worker: String,
    text: String,
) -> Result<(), String> {
    match threads.controls(&id).as_ref() {
        Some(controls) => controls.workers.message(&worker, &text),
        _ => Err("the thread is not open, so it has no running workers".into()),
    }
}

/// Spec 71: runs a worker's task again, on another model or the role's.
#[tauri::command]
pub async fn restart_worker(
    threads: Shared<'_>,
    id: String,
    worker: String,
    model: Option<String>,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.admit_existing(&id)?;
    threads.check_hold(&id)?;
    let Some(controls) = threads.controls(&id) else {
        return Err("open the thread first; its workers run only while it is open".into());
    };
    if controls.hub.state().phase == harness_contracts::RunPhase::Ended {
        return Err("the run has ended; ask the main agent for new work instead".into());
    }
    controls
        .workers
        .restart(&worker, model.filter(|model| !model.is_empty()))
        .map(|_| ())
}

/// Stops one worker of the open thread; its row then reads stopped.
#[tauri::command]
pub fn stop_worker(threads: Shared<'_>, id: String, worker: String) -> Result<(), String> {
    match threads.controls(&id).as_ref() {
        Some(controls) => controls.workers.stop(&worker),
        _ => Err("the thread is not open, so it has no running workers".into()),
    }
}
