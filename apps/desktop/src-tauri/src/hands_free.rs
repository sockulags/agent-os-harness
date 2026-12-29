//! Hands-free listens in one conversation for the whole app.
use harness_contracts::{ThinkContext, ThinkReply};
use harness_core::addons::hands_free::Conversation;
use tauri::State;

#[tauri::command]
pub async fn think_aloud(
    think: State<'_, Conversation>,
    text: String,
    context: ThinkContext,
) -> Result<ThinkReply, String> {
    let home = harness_core::paths::harness_home().ok_or("no home folder for Harness")?;
    think.hear(&home, &text, &context).await
}

#[tauri::command]
pub async fn forget_thoughts(think: State<'_, Conversation>) -> Result<(), String> {
    think.forget().await;
    Ok(())
}
