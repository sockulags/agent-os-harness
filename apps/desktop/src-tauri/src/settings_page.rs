//! Spec 53: the settings page. Lucas's changes go through the same check and log as the main
//! agent's, with Lucas as the author; open threads pick them up on their next turn.

use harness_contracts::{SettingScope, SettingsPage};
use harness_core::paths;
use harness_core::settings_change::{ChangeRequest, SettingsFiles, typed_value};

fn files() -> Result<SettingsFiles, String> {
    paths::harness_home()
        .map(SettingsFiles::new)
        .ok_or_else(|| "no home folder for Harness".to_owned())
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
