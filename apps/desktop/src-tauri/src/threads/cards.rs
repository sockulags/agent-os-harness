//! Answering and closing the questions a thread asks.
use super::*;

/// Spec 69: the user closes a question without answering it.
#[tauri::command]
pub fn dismiss_card(threads: Shared<'_>, id: String, card: String) -> Result<(), String> {
    let open = threads.controls(&id).map(|controls| controls.cards.clone());
    match open {
        Some(cards) => cards.dismiss(&card),
        // Nothing waits in a thread that is not open: the card is only marked closed.
        None => {
            let deps = threads.deps();
            deps.store()
                .open(&id)
                .and_then(|mut thread| {
                    thread.append(harness_contracts::ThreadEvent::CardAnswer {
                        id: card,
                        answer: session::DISMISSED.to_owned(),
                        auto: false,
                    })
                })
                .map(|_| ())
                .map_err(|error| error.to_string())?;
            if let Some(notify) = &deps.notify {
                notify(&id);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn answer_card(
    threads: Shared<'_>,
    id: String,
    card: String,
    answer: String,
) -> Result<(), String> {
    answer_card_in(&threads, id, card, answer).await
}

pub(super) async fn answer_card_in(
    threads: &Threads,
    id: String,
    card: String,
    answer: String,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.check_hold(&id)?;
    threads.admit_existing(&id)?;
    let controls = threads.activate(&id).await?;
    if !controls.busy() {
        threads.queued.check_idle(&id)?;
    }
    if let session::Answered::AsMessage(message) = controls.cards.answer(&card, &answer) {
        threads.queued.push(
            &id,
            Queued {
                legacy_limits: None,
                text: message,
                attachments: Vec::new(),
            },
        )?;
        threads.send_waiting(controls)?;
    }
    Ok(())
}
