//! Think aloud listens in one conversation for the whole app.
use std::sync::Arc;

use harness_contracts::{SpeechEvent, ThinkContext, ThinkReply};
use harness_core::speech::Speech;
use harness_core::think::Conversation;
use tauri::State;
use tauri::ipc::Channel;

#[tauri::command]
pub async fn think_aloud(
    think: State<'_, Conversation>,
    text: String,
    context: ThinkContext,
) -> Result<ThinkReply, String> {
    think.hear(&text, &context).await
}

#[tauri::command]
pub async fn forget_thoughts(think: State<'_, Conversation>) -> Result<(), String> {
    think.forget().await;
    Ok(())
}

#[tauri::command]
pub fn speech_available() -> bool {
    harness_core::speech::program().is_some()
}

#[tauri::command]
pub async fn listen_start(
    speech: State<'_, Speech>,
    language: String,
    words: Vec<String>,
    on_event: Channel<SpeechEvent>,
) -> Result<(), String> {
    let report = Arc::new(move |event| {
        // A page that is gone has nobody to tell.
        let _ = on_event.send(event);
    });
    speech.start(&language, &words, report).await
}

/// The samples come as the raw body.
#[tauri::command]
pub async fn listen_audio(
    speech: State<'_, Speech>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(pcm) = request.body() else {
        return Err("The sound came without its samples.".into());
    };
    speech.audio(pcm).await
}

#[tauri::command]
pub async fn listen_stop(speech: State<'_, Speech>) -> Result<(), String> {
    speech.stop().await;
    Ok(())
}
