//! Think aloud listens in one conversation for the whole app.
use harness_contracts::{ThinkContext, ThinkReply};
use harness_core::think::Listener;
use tauri::State;

#[derive(Default)]
pub struct Think(tokio::sync::Mutex<Listener>);

#[tauri::command]
pub async fn think_aloud(
    think: State<'_, Think>,
    text: String,
    context: ThinkContext,
) -> Result<ThinkReply, String> {
    think.0.lock().await.hear(&text, &context).await
}

#[tauri::command]
pub async fn forget_thoughts(think: State<'_, Think>) -> Result<(), String> {
    think.0.lock().await.forget();
    Ok(())
}
