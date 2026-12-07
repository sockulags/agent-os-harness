//! The desktop shell: a window over the Rust core. The UI asks for state through commands and
//! never works it out on its own.

use std::path::Path;

use harness_contracts::{CapabilityMatrix, VERSION};
use harness_core::paths;

#[tauri::command]
fn app_version() -> &'static str {
    VERSION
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

pub fn run() {
    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            app_version,
            probe_matrix,
            theme_override
        ])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        eprintln!("Harness could not start: {error}");
        std::process::exit(1);
    }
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
}
