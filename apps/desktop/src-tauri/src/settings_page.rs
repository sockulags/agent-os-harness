//! Spec 53: the settings page. Lucas's changes go through the same check and log as the main
//! agent's, with Lucas as the author; open threads pick them up on their next turn.

use harness_contracts::{AgentOsSource, SettingScope, SettingsPage};
use harness_core::settings_change::{ChangeRequest, SettingsFiles, typed_value};
use harness_core::{agent_os, paths};

fn files() -> Result<SettingsFiles, String> {
    paths::harness_home()
        .map(SettingsFiles::new)
        .ok_or_else(|| "no home folder for Harness".to_owned())
}

/// Lucas's preferences in his own words; the main agent gets them on its next turn.
#[tauri::command]
pub fn preferences() -> Result<String, String> {
    let home = paths::harness_home().ok_or("no home folder for Harness")?;
    Ok(harness_core::preferences::read(&home))
}

#[tauri::command]
pub fn save_preferences(text: String) -> Result<(), String> {
    let home = paths::harness_home().ok_or("no home folder for Harness")?;
    harness_core::preferences::write(&home, &text)
}

#[tauri::command]
pub fn settings_page() -> Result<SettingsPage, String> {
    files()?.page()
}

/// `value` is what Lucas typed: JSON, or plain text for a string.
#[tauri::command]
pub fn change_setting(key: String, value: String, reason: String) -> Result<(), String> {
    files()?
        .change(ChangeRequest {
            scope: SettingScope::Global,
            project: None,
            key: &key,
            value: typed_value(&value),
            reason: &reason,
            thread: None,
        })
        .map(|_| ())
}

#[tauri::command]
pub fn undo_setting_change(change: u64) -> Result<(), String> {
    files()?.undo(change, None).map(|_| ())
}

fn agent_os_settings() -> Result<(harness_contracts::AgentOsSettings, std::path::PathBuf), String> {
    let home = paths::harness_home().ok_or("no home folder for Harness")?;
    let settings = harness_core::settings::load_from(&home.join("settings.json"))?;
    Ok((settings.agent_os, home))
}

/// Spec 55: the agent-os source in use. Clones the repository on first use; never fetches.
#[tauri::command]
pub async fn agent_os_source() -> Result<AgentOsSource, String> {
    let (settings, home) = agent_os_settings()?;
    tauri::async_runtime::spawn_blocking(move || agent_os::source(&settings, &home))
        .await
        .map_err(|error| error.to_string())
}

/// Spec 55: fetches the newest commit of the chosen ref for threads that start from now on.
#[tauri::command]
pub async fn fetch_agent_os(use_main: bool) -> Result<AgentOsSource, String> {
    let (settings, home) = agent_os_settings()?;
    tauri::async_runtime::spawn_blocking(move || {
        if use_main {
            agent_os::use_latest_main(&home)
        } else {
            agent_os::fetch(&settings, &home)
        }
    })
    .await
    .map_err(|error| error.to_string())?
}
