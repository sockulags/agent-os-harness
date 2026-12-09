//! The desktop shell: a window over the Rust core. The UI asks for state through commands and
//! never works it out on its own.

mod settings_page;
mod threads;
mod updates;

use std::path::{Path, PathBuf};

use harness_contracts::{CapabilityMatrix, FolderListing, VERSION};
use harness_core::{paths, settings};
use tauri::{RunEvent, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn app_version() -> &'static str {
    VERSION
}

/// The new-thread folder picker: the folders in `path`, or the places to start from.
#[tauri::command]
fn list_folders(path: Option<String>) -> Result<FolderListing, String> {
    let home = std::env::home_dir();
    harness_core::folders::list(path.as_deref().map(Path::new), home.as_deref())
}

#[tauri::command]
fn probe_matrix() -> Result<Option<CapabilityMatrix>, String> {
    paths::latest_probe().map_or(Ok(None), |path| read_matrix(&path))
}

#[tauri::command]
fn theme_override() -> Result<Option<serde_json::Value>, String> {
    paths::theme_override().map_or(Ok(None), |path| read_json(&path))
}

fn read_json(path: &Path) -> Result<Option<serde_json::Value>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text)
            .map(Some)
            .map_err(|error| format!("{} is not valid JSON: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("could not read {}: {error}", path.display())),
    }
}

fn read_matrix(path: &Path) -> Result<Option<CapabilityMatrix>, String> {
    read_json(path)?
        .map(|value| {
            serde_json::from_value(value)
                .map_err(|error| format!("{} is not a probe matrix: {error}", path.display()))
        })
        .transpose()
}

#[derive(Debug, PartialEq)]
enum Mode {
    Window,
    /// Start without a window, write the version to a file and exit. Used by the release
    /// rehearsal to show an installed build starts.
    SelfCheck(PathBuf),
    /// Start without a window, install any newer release at once and exit.
    UpdateNow,
}

fn mode(args: &[String]) -> Mode {
    match args.first().map(String::as_str) {
        Some("--self-check") => Mode::SelfCheck(
            args.get(1)
                .map_or_else(|| PathBuf::from("harness-self-check.txt"), PathBuf::from),
        ),
        Some("--update-now") => Mode::UpdateNow,
        _ => Mode::Window,
    }
}

pub fn run() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = mode(&args);
    let settings = match settings::load() {
        Ok(settings) => settings,
        Err(error) => {
            eprintln!("{error}; using default settings");
            Default::default()
        }
    };
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending::default())
        .invoke_handler(tauri::generate_handler![
            app_version,
            list_folders,
            probe_matrix,
            theme_override,
            threads::main_agents,
            threads::list_threads,
            threads::thread_view,
            threads::start_thread,
            threads::send_message,
            threads::change_choice,
            threads::stop_turn,
            threads::default_trust,
            threads::stop_worker,
            threads::undo_setting,
            threads::answer_card,
            threads::run_probe,
            threads::resources,
            threads::stop_process,
            settings_page::settings_page,
            settings_page::change_setting,
            settings_page::undo_setting_change,
            settings_page::agent_os_source,
            settings_page::fetch_agent_os
        ])
        .setup(move |app| {
            let handle = app.handle();
            match &mode {
                Mode::Window => {
                    threads::install(app, settings.clone());
                    WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                        .title("Harness")
                        .inner_size(1100.0, 760.0)
                        .min_inner_size(640.0, 480.0)
                        .build()?;
                    updates::start_background(handle, settings.updates.clone());
                }
                Mode::SelfCheck(file) => {
                    // The bundle's version, which is what an update changes.
                    let version = app.package_info().version.to_string();
                    let code = match std::fs::write(file, version) {
                        Ok(()) => 0,
                        Err(error) => {
                            eprintln!("could not write {}: {error}", file.display());
                            1
                        }
                    };
                    handle.exit(code);
                }
                Mode::UpdateNow => updates::update_now(handle, settings.updates.clone()),
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(error) => {
            eprintln!("Harness could not start: {error}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| {
        if let RunEvent::ExitRequested { .. } = event {
            updates::install_pending(handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_matrix_is_none_and_a_broken_one_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("latest.json");
        assert_eq!(read_matrix(&path), Ok(None));

        std::fs::write(&path, "{\"date\": 1}").unwrap();
        assert!(
            read_matrix(&path)
                .unwrap_err()
                .contains("not a probe matrix")
        );

        std::fs::write(
            &path,
            r#"{"date":"2026-12-07","os":"windows","harnessVersion":"0.0.1","providers":[]}"#,
        )
        .unwrap();
        assert_eq!(read_matrix(&path).unwrap().unwrap().date, "2026-12-07");
    }

    #[test]
    fn reads_the_headless_modes() {
        let args = |list: &[&str]| list.iter().map(|arg| (*arg).to_owned()).collect::<Vec<_>>();
        assert_eq!(mode(&args(&[])), Mode::Window);
        assert_eq!(mode(&args(&["--update-now"])), Mode::UpdateNow);
        assert_eq!(
            mode(&args(&["--self-check", "out.txt"])),
            Mode::SelfCheck(PathBuf::from("out.txt"))
        );
    }
}
