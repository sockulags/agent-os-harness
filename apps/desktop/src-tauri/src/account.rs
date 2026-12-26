//! The Google account Gemini runs on.
use crate::threads;
use harness_core::settings;

#[tauri::command]
pub(crate) async fn gemini_account(
    threads: tauri::State<'_, std::sync::Arc<threads::Threads>>,
    sign_in: bool,
) -> Result<String, String> {
    static ACCOUNT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = ACCOUNT
        .try_lock()
        .map_err(|_| "A Gemini account check is already running.".to_owned())?;
    let deps = threads.deps();
    settings::check_provider(&deps.settings, "gemini")?;
    let provider = deps
        .providers
        .iter()
        .find(|def| def.id == "gemini")
        .ok_or("Gemini is unavailable.")?;
    harness_core::antigravity::account(provider, sign_in).await
}
