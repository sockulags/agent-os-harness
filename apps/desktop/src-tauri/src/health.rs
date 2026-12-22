//! Problems the user has to know about, and what a bug report needs. A release build has no
//! console, so without this a failed start only looks like an empty app.

use std::sync::{Mutex, PoisonError};

use harness_contracts::AppHealth;
use harness_core::{log, paths, settings};
use tauri::State;

/// How much of the log goes into the copied diagnostics.
const LOG_BYTES: u64 = 16 * 1024;

#[derive(Default)]
pub struct Health(Mutex<Vec<String>>);

impl Health {
    pub fn report(&self, problem: String) {
        log::note(&problem);
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(problem);
    }

    fn problems(&self) -> Vec<String> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

/// Writes panics to the log before the default message, from the first line of `run`.
pub fn start() {
    if let Some(home) = paths::harness_home() {
        log::start(&home);
    }
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::note(format!("Harness panicked: {info}"));
        before(info);
    }));
}

#[tauri::command(async)]
pub fn app_health(app: tauri::AppHandle, health: State<'_, Health>) -> AppHealth {
    let mut problems = health.problems();
    // The file may have broken after the start, or been mended since.
    match settings::load() {
        Ok(_) => problems.retain(|problem| !problem.contains(SETTINGS)),
        Err(error) if !problems.iter().any(|problem| problem.contains(SETTINGS)) => {
            problems.push(error);
        }
        Err(_) => {}
    }
    let tail = paths::harness_home()
        .map(|home| log::tail(&home, LOG_BYTES))
        .unwrap_or_default();
    AppHealth {
        diagnostics: diagnostics(&app.package_info().version.to_string(), &problems, &tail),
        problems,
    }
}

const SETTINGS: &str = "settings.json";

fn diagnostics(version: &str, problems: &[String], log: &str) -> String {
    let text = format!(
        "Harness {version} on {} {}\n\nProblems:\n{}\n\nLog:\n{log}",
        std::env::consts::OS,
        std::env::consts::ARCH,
        if problems.is_empty() {
            "none".to_owned()
        } else {
            problems.join("\n")
        }
    );
    // A report is often pasted in public, so it does not carry the account's name.
    match std::env::home_dir() {
        Some(home) if home.parent().is_some() => text.replace(&home.display().to_string(), "~"),
        _ => text,
    }
}

#[tauri::command(async)]
pub fn open_logs() -> Result<(), String> {
    let home = paths::harness_home().ok_or("no home folder for Harness")?;
    let folder = log::folder(&home);
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    crate::open_folder(&folder)
}

#[tauri::command]
pub fn report_ui_error(message: String) {
    let message: String = message.chars().take(4000).collect();
    log::note(format!("The window failed to draw: {message}"));
}

#[test]
fn diagnostics_name_the_problem_but_not_the_users_folder() {
    let home = std::env::home_dir().unwrap();
    let problem = format!("{} is damaged", home.join("x").display());
    let text = diagnostics("1.2.3", &[problem], "a line");
    assert!(text.contains("Harness 1.2.3") && text.ends_with("a line"));
    assert!(text.contains("~") && !text.contains(&*home.join("x").to_string_lossy()));
}
