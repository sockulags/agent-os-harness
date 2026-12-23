//! Think aloud listens in one conversation for the whole app.
use harness_contracts::{ThinkContext, ThinkReply};
use harness_core::think::Conversation;
use tauri::State;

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
