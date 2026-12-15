use super::*;

/// Spec 61: Stop from the sidebar: the turn, every worker and the agent's process.
#[tauri::command]
pub async fn stop_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    pause_thread(threads, id).await
}

#[tauri::command]
pub async fn pause_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    let admission = threads.admission.lock().await;
    let controls = threads.activate(&id).await?;
    controls.stopped.store(true, Ordering::SeqCst);
    controls.inbox.changed.notify_waiters();
    let persisted = (controls.pause)();
    drop(admission);
    let (cards, canceller, workers) = (&controls.cards, &controls.canceller, &controls.workers);
    cards.interrupt();
    canceller.cancel();
    let grace = Duration::from_secs(workers.settings().workers.wait_seconds);
    let (main_stopped, workers_stopped) = tokio::join!(
        tokio::time::timeout(grace, controls.session.lock()),
        workers.stop_all(),
    );
    let session = match main_stopped {
        Ok(session) => session,
        Err(_) => {
            canceller.stop_process().await;
            controls.session.lock().await
        }
    };
    let active = session
        .as_ref()
        .filter(|session| session.id() == id)
        .ok_or("Thread changed.")?;
    active.drain_checks().await;
    active.save_hold(true).map_err(|e| e.to_string())?;
    drop(session);
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    persisted.map_err(|e| e.to_string())?;
    workers_stopped
}

#[tauri::command]
pub async fn resume_thread(
    threads: Shared<'_>,
    id: String,
    guidance: String,
    release_reserve: Option<u8>,
    excluded: Option<Vec<harness_contracts::TaskLink>>,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.admit_existing(&id)?;
    let controls = threads.activate(&id).await?;
    let session = controls
        .session
        .try_lock()
        .map_err(|_| "Wait for the turn to stop.")?;
    let active = session
        .as_ref()
        .filter(|session| session.id() == id)
        .ok_or("Thread changed.")?;
    if !active.hub().on_hold() {
        return Err("This thread is not paused.".into());
    }
    if active
        .workers()
        .all()
        .iter()
        .any(|worker| !worker.state.finished())
    {
        return Err("Wait for the workers to stop before resuming.".into());
    }
    if threads.queued.uncertain(&id)?.is_some() {
        return Err("Review the unconfirmed delivery first.".into());
    }
    let previous = active.hub().state();
    let saved = previous.quota_reserve;
    let reserve = if let Some(expected) = release_reserve {
        if saved != Some(expected) {
            return Err("The quota reserve changed. Review it before resuming.".into());
        }
        0
    } else {
        saved.unwrap_or_default()
    };
    active.select_resume(excluded.unwrap_or_default())?;
    let message = match active
        .save_hold(false)
        .map_err(|e| e.to_string())
        .and_then(|_| threads.queued.resume(&id, &guidance))
    {
        Ok(message) => message,
        Err(reason) => {
            active
                .restore_pause(previous)
                .map_err(|e| format!("{reason} Failed to restore pause: {e}"))?;
            return Err(reason);
        }
    };
    let policy = (reserve > 0).then_some(night::Night {
        reserve,
        stop: None,
    });
    threads.schedule(controls.clone(), Some(message), policy);
    Ok(())
}
