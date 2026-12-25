//! The desktop shell: a window over the Rust core. The UI asks for state through commands and
//! never works it out on its own.

mod automations;
#[cfg(windows)]
mod background;
mod backup;
mod dialogs;
mod health;
mod media;
mod project;
mod project_git;
mod projects;
mod remote;
mod render;
mod settings_page;
mod think;
mod threads;
mod updates;
mod viewer;

use std::path::{Path, PathBuf};

use harness_contracts::{CapabilityMatrix, WindowMaterial, WindowShell};
use harness_core::{paths, settings};
use tauri::{RunEvent, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
async fn gemini_account(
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

#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Spec 62: how the window was drawn, so the UI paints what the window lacks.
#[tauri::command]
fn window_shell(shell: tauri::State<'_, WindowShell>) -> WindowShell {
    *shell
}

/// The window this machine can draw. Glass is for Windows 11 only; the frame is ours on every
/// Windows.
fn window_shell_for(glass_setting: bool) -> WindowShell {
    WindowShell {
        glass: glass_setting && windows_11(),
        custom_frame: cfg!(windows),
    }
}

#[cfg(windows)]
fn windows_11() -> bool {
    windows_version::OsVersion::current().build >= 22_000
}

#[cfg(not(windows))]
fn windows_11() -> bool {
    false
}

fn web_link(url: &str) -> Result<tauri::Url, String> {
    let parsed = tauri::Url::parse(url).map_err(|error| error.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https")
        || !parsed.has_host()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("Only web links without embedded credentials can open here.".into());
    }
    Ok(parsed)
}

#[tauri::command(async)]
fn open_web_link(url: String) -> Result<(), String> {
    let link = web_link(&url)?;
    let program = if cfg!(windows) {
        "explorer.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    harness_acp::no_window(&mut std::process::Command::new(program))
        .arg(link.as_str())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the browser: {error}"))
}

/// Opens a folder in the system's file manager.
pub(crate) fn open_folder(folder: &Path) -> Result<(), String> {
    if !folder.is_dir() {
        return Err(format!("{} is not a folder", folder.display()));
    }
    let program = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program)
        .arg(folder)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("could not open {}: {error}", folder.display()))
}

#[tauri::command(async)]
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

/// The id the UI gives its maximize button, where Windows 11 shows the snap layouts.
const MAXIMIZE_BUTTON: &str = "window-maximize";

/// Spec 62: one window, titled with the name users know. Without a native frame, the shadow
/// keeps Windows 11's rounded corners and the border Windows draws around it.
fn main_window(
    app: &tauri::App,
    shell: WindowShell,
    material: WindowMaterial,
) -> tauri::Result<()> {
    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Harness")
        .inner_size(1100.0, 760.0)
        .min_inner_size(640.0, 480.0)
        // Spec 68: files dropped on the composer reach the page as a drop, not as a window event.
        .disable_drag_drop_handler();
    if shell.custom_frame {
        builder = builder.decorations(false).shadow(true);
    }
    if shell.glass {
        // Tauri clears a transparent window only when it has a background colour. Without one,
        // the first light frame stays behind the page and shows as a pale area after a resize.
        builder = builder
            .transparent(true)
            .background_color(tauri::window::Color(0, 0, 0, 0))
            .effects(
                tauri::window::EffectsBuilder::new()
                    .effect(backdrop(material))
                    .build(),
            );
    }
    builder.build().map(|_| ())
}

/// Acrylic is redrawn late on every move and resize of the window (Windows 10 1903+ and
/// Windows 11), which the user felt as the whole app stuttering; Mica is drawn once.
fn backdrop(material: WindowMaterial) -> tauri::window::Effect {
    match material {
        WindowMaterial::Mica => tauri::window::Effect::Mica,
        WindowMaterial::Acrylic => tauri::window::Effect::Acrylic,
    }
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

/// A second start brings the open window forward; two apps would each count their own limits.
/// The headless modes run beside an open app, and another `HARNESS_HOME` is another profile.
fn single_instance(mode: &Mode) -> tauri::Builder<tauri::Wry> {
    let builder = tauri::Builder::default();
    if *mode != Mode::Window || std::env::var_os("HARNESS_HOME").is_some() {
        return builder;
    }
    builder.plugin(tauri_plugin_single_instance::init(|app, _args, _folder| {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }))
}

pub fn run() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = mode(&args);
    health::start();
    let health = health::Health::default();
    let settings = match paths::harness_home() {
        Some(home) => {
            let (settings, problem) = settings::load_for_start(&home);
            if let Some(problem) = problem {
                health.report(problem);
            }
            settings
        }
        None => Default::default(),
    };
    let shell = window_shell_for(settings.window.glass);
    let material = settings.window.material;
    let app = render::protocol(media::protocol(single_instance(&mode)))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        // Windows 11 shows its snap layouts over our own maximize button.
        .plugin(
            tauri_plugin_snap_layout::init()
                .button_id(MAXIMIZE_BUTTON)
                .build(),
        )
        .manage(settings.updates.clone())
        .manage(updates::Pending::default())
        .manage(shell)
        .manage(health)
        .manage(viewer::Viewers::default())
        .manage(harness_core::think::Conversation::default())
        .manage(harness_core::speech::Speech::default())
        .on_window_event(viewer::cleanup)
        .invoke_handler(viewer::restrict(tauri::generate_handler![
            app_version,
            health::app_health,
            health::open_logs,
            health::report_ui_error,
            viewer::open_viewer,
            viewer::viewer_content,
            viewer::viewer_annotation,
            think::think_aloud,
            think::forget_thoughts,
            think::speech_available,
            think::listen_start,
            think::listen_audio,
            think::listen_stop,
            project_git::git_project,
            project_git::git_issue,
            project_git::git_search_issues,
            project_git::git_diff,
            project_git::git_compare,
            project_git::git_merge,
            automations::automations,
            automations::save_schedule,
            automations::enable_schedule,
            automations::delete_schedule,
            automations::run_schedule,
            automations::watch_pull,
            automations::unwatch_pull,
            projects::list_projects,
            projects::create_project,
            projects::edit_project,
            projects::add_project_repository,
            projects::remove_project_repository,
            projects::edit_project_memory,
            projects::visit::visit_project,
            projects::visit::move_thread,
            projects::visit::project_files,
            projects::visit::add_project_files,
            projects::visit::remove_project_file,
            projects::visit::project_prompt,
            open_web_link,
            window_shell,
            project::list_folders,
            project::folder_trouble,
            #[cfg(windows)]
            dialogs::choose_project,
            backup::check_backup,
            backup::export_backup,
            backup::open_backup,
            backup::import_backup,
            backup::cancel_import,
            threads::probe_matrix,
            gemini_account,
            threads::provider_versions,
            threads::catalog::provider_usage,
            threads::catalog::refresh_provider_usage,
            threads::catalog::token_use,
            threads::sync_providers,
            theme_override,
            threads::main_agents,
            threads::list_threads,
            threads::rename_thread,
            threads::pin_thread,
            threads::rows::mark_thread,
            threads::rows::search::search_threads,
            threads::archive_thread,
            threads::restore_thread,
            threads::delete_thread,
            threads::storage,
            threads::free_space,
            threads::remove_copy,
            threads::copy_changes,
            threads::pausing::stop_thread,
            threads::pausing::pause_thread,
            threads::pausing::resume_thread,
            threads::undo_builder,
            threads::open_thread_folder,
            project::project_context,
            project::project_map,
            project::approve_project_servers,
            project::project_servers_wait,
            project::override_route,
            threads::thread_view,
            threads::thread_live,
            threads::thread_review,
            threads::thread_changes,
            threads::file_patch,
            threads::keep_seen,
            threads::checkpoints,
            threads::conflicts,
            threads::project_memory,
            threads::review_artifact,
            threads::start_thread,
            threads::prepare_checkout,
            threads::inbox::send_message,
            threads::inbox::send_later,
            threads::change_choice,
            threads::stop_turn,
            threads::default_trust,
            threads::stop_worker,
            threads::message_worker,
            threads::restart_worker,
            threads::compact_thread,
            threads::undo_setting,
            threads::answer_card,
            threads::dismiss_card,
            threads::rerun_thread,
            threads::switch_main_agent,
            updates::update_ready,
            updates::update_notes,
            updates::check_for_updates,
            updates::restart_to_update,
            threads::steer_turn,
            threads::unqueue_message,
            threads::inbox::dismiss_delivery,
            threads::run_probe,
            threads::resources,
            threads::stop_process,
            media::review::git_review_view,
            media::review::close_git_review,
            media::review::restore_attachments,
            media::save_attachment,
            media::open_media,
            media::preview_html,
            media::reveal_media,
            settings_page::settings_page,
            settings_page::setting_fields,
            settings_page::preferences,
            settings_page::save_preferences,
            settings_page::change_setting,
            settings_page::undo_setting_change,
            settings_page::skills,
            settings_page::read_skill,
            settings_page::change_skill,
            remote::remote_status,
            remote::remote_enable,
            remote::remote_pair,
            remote::remote_forget
        ]))
        .setup(move |app| {
            let handle = app.handle();
            match &mode {
                Mode::Window => {
                    threads::install(app, settings.clone());
                    automations::install(app);
                    projects::install(app);
                    backup::install(app);
                    main_window(app, shell, material)?;
                    remote::install(app);
                    #[cfg(windows)]
                    if let Err(error) = background::install(handle) {
                        harness_core::log::note(format!("Background mode unavailable: {error}"));
                    }
                    updates::start_background(handle, settings.updates.clone());
                }
                Mode::SelfCheck(file) => {
                    // The bundle's version, which is what an update changes.
                    let version = app.package_info().version.to_string();
                    let code = match std::fs::write(file, version) {
                        Ok(()) => 0,
                        Err(error) => {
                            harness_core::log::note(format!(
                                "could not write {}: {error}",
                                file.display()
                            ));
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
            harness_core::log::note(format!("Harness could not start: {error}"));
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
    fn web_links_preserve_pr_targets_and_reject_local_commands() {
        let link = "https://github.com/example/app/pull/110?x=1&y=two#discussion";
        assert_eq!(web_link(link).unwrap().as_str(), link);
        for bad in [
            "file:///tmp/test",
            "javascript:void(0)",
            "shell:AppsFolder",
            "https://name@host/",
            "/local",
        ] {
            assert!(web_link(bad).is_err());
        }
    }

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
