//! A thread that goes on in a fresh session, with another main agent, or runs again.
use super::*;

/// Spec 71: the main agent goes on in a fresh session that reads the latest messages first.
#[tauri::command]
pub async fn compact_thread(threads: Shared<'_>, id: String) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.retire_idle_session(&id).await?;
    let session = ThreadSession::compact(threads.deps(), &id).map_err(|error| error.to_string())?;
    threads.adopt(session).await;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

/// Spec 70: a new thread with the same project, main agent, picks and first message.
#[tauri::command]
pub async fn rerun_thread(threads: Shared<'_>, id: String) -> Result<String, String> {
    let _admission = threads.admission.lock().await;
    let store = threads.deps().store();
    let meta = store.meta(&id).map_err(|error| error.to_string())?;
    let entries = store.entries(&id).map_err(|error| error.to_string())?;
    let (message, attachments) = entries
        .iter()
        .find_map(|entry| match &entry.event {
            harness_contracts::ThreadEvent::UserMessage { text, attachments }
                if entry.worker.is_none() =>
            {
                Some((text.clone(), attachments.clone()))
            }
            _ => None,
        })
        .ok_or("the thread has no first message to run again")?;
    let choice = ThreadChoice {
        model: meta.model,
        thought_level: meta.thought_level,
        trust: meta.trust,
    };
    let project = (meta.project.map(PathBuf::from)).map(|p| thread_origin(&p).unwrap_or(p));
    let project = threads.admit(None, project)?;
    let mut session =
        ThreadSession::create(threads.deps(), &meta.provider, project, &message, choice)
            .map_err(|error| error.to_string())?;
    let new_id = session.id();
    session.own_thread().map_err(|error| error.to_string())?;
    let controls = threads.adopt(session).await;
    threads.run_turn_with(controls, message, attachments)?;
    Ok(new_id)
}

/// Spec 70: the thread goes on with another main agent, which reads the latest messages first.
#[tauri::command]
pub async fn switch_main_agent(
    threads: Shared<'_>,
    id: String,
    provider: String,
    model: Option<String>,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.retire_idle_session(&id).await?;
    let session = ThreadSession::switch_main_agent(
        threads.deps(),
        &id,
        &provider,
        model.filter(|model| !model.is_empty()),
    )
    .map_err(|error| error.to_string())?;
    threads.adopt(session).await;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}
