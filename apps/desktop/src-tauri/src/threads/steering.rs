//! Stopping a turn, and the messages that wait for it.
use super::*;

#[tauri::command]
pub fn stop_turn(threads: Shared<'_>, id: String) -> Result<Vec<Queued>, String> {
    threads.stop_and_restore(&id)
}

/// Spec 69, 73: the user sends their waiting messages now: into the running turn when the agent
/// takes them there, otherwise the turn stops and they go at once.
#[tauri::command]
pub async fn steer_turn(threads: Shared<'_>, id: String) -> Result<(), String> {
    threads.check_hold(&id)?;
    let controls = {
        let _admission = threads.admission.lock().await;
        threads.admit_existing(&id)?;
        let controls = threads.activate(&id).await?;
        if !controls.busy() {
            return threads.send_waiting(controls);
        }
        if controls.choice.peek().is_some() {
            return Err("Your model or permissions change applies to the next turn. The message stays queued.".into());
        }
        controls
    };
    let waiting = threads.queued.start_steering(&id, None)?;
    if waiting.is_empty() {
        return Ok(());
    }
    let message = waiting
        .iter()
        .map(|queued| queued.text.clone())
        .collect::<Vec<_>>();
    let attachments: Vec<MediaFile> = waiting
        .iter()
        .flat_map(|queued| queued.attachments.clone())
        .collect();
    let injected = controls.steerer.steer_batch(message, attachments).await?;
    threads.queued.finish_steering(&id, &waiting, injected)?;
    let _admission = threads.admission.lock().await;
    if controls.busy() {
        if !injected {
            controls.canceller.cancel();
        }
    } else {
        threads.admit_existing(&id)?;
        threads.send_waiting(controls)?;
    }
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

#[tauri::command]
pub fn unqueue_message(
    threads: Shared<'_>,
    id: String,
    index: usize,
    revision: u32,
) -> Result<Option<Queued>, String> {
    let taken = threads.queued.remove(&id, index, revision);
    threads.deferred.wake();
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    taken
}
