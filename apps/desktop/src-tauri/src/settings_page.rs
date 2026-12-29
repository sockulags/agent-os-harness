//! Spec 53: the settings page. The user's changes go through the same check and log as the main
//! agent's, with the user as the author; open threads pick them up on their next turn.

use harness_contracts::settings_form::SettingField;
use harness_contracts::{AddonsSettings, SettingScope, SettingsPage, SkillChange, SkillInfo};
use harness_core::settings_change::{ChangeRequest, SettingsFiles, typed_value};
use harness_core::{paths, skills::Catalog};

fn files() -> Result<SettingsFiles, String> {
    paths::harness_home()
        .map(SettingsFiles::new)
        .ok_or_else(|| "no home folder for Harness".to_owned())
}

/// The user's preferences in their own words; the main agent gets them on its next turn.
#[tauri::command(async)]
pub fn preferences() -> Result<String, String> {
    let home = paths::harness_home().ok_or("no home folder for Harness")?;
    Ok(harness_core::preferences::read(&home))
}

#[tauri::command(async)]
pub fn save_preferences(text: String) -> Result<(), String> {
    let home = paths::harness_home().ok_or("no home folder for Harness")?;
    harness_core::preferences::write(&home, &text)
}

/// What the user has added to the work with code.
#[tauri::command(async)]
pub fn addons() -> Result<AddonsSettings, String> {
    let home = paths::harness_home().ok_or("no home folder for Harness")?;
    Ok(harness_core::addons::chosen(&home))
}

#[tauri::command(async)]
pub fn settings_page() -> Result<SettingsPage, String> {
    files()?.page()
}

/// How the page edits each key: its allowed values and limits.
#[tauri::command(async)]
pub fn setting_fields(
    threads: tauri::State<'_, std::sync::Arc<crate::threads::Threads>>,
) -> Result<Vec<SettingField>, String> {
    let deps = threads.deps();
    files()?.fields(&deps.providers, deps.probe.as_ref())
}

/// `value` is what the user typed: JSON, or plain text for a string.
#[tauri::command(async)]
pub fn change_setting(
    app: tauri::AppHandle,
    key: String,
    value: String,
    reason: String,
) -> Result<(), String> {
    files()?
        .change(ChangeRequest {
            scope: SettingScope::Global,
            project: None,
            key: &key,
            value: typed_value(&value),
            reason: &reason,
            thread: None,
        })
        .map(|change| wake_queues(&app, &change.key))
}

fn wake_queues(app: &tauri::AppHandle, key: &str) {
    use tauri::Manager;
    match key {
        "threads.maxParallel" | "threads" => {
            if let Some(threads) = app.try_state::<std::sync::Arc<crate::threads::Threads>>() {
                threads.capacity_changed();
            }
        }
        "workers.maxParallel" | "workers" => harness_core::workers::Workers::capacity_changed(),
        _ => {}
    }
}

#[tauri::command(async)]
pub fn undo_setting_change(app: tauri::AppHandle, change: u64) -> Result<(), String> {
    files()?
        .undo(change, None)
        .map(|change| wake_queues(&app, &change.key))
}

fn catalog(project: Option<String>, provider: String) -> Result<Catalog, String> {
    let home = paths::harness_home().ok_or("No Harness home folder.")?;
    Ok(Catalog::new(
        &home,
        project.as_deref().map(std::path::Path::new),
        &provider,
    ))
}

#[tauri::command]
pub async fn skills(project: Option<String>, provider: String) -> Result<Vec<SkillInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || catalog(project, provider)?.list())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_skill(
    project: Option<String>,
    provider: String,
    id: String,
    version: Option<u32>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || catalog(project, provider)?.inspect(&id, version))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn change_skill(change: SkillChange) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || catalog(None, String::new())?.change(change))
        .await
        .map_err(|e| e.to_string())?
}
