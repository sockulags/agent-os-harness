//! Reads `settings.json` from the Harness home folder.

use std::path::Path;

use harness_contracts::Settings;

use crate::paths;

/// Settings from the Harness home folder, or the defaults when there is no file.
pub fn load() -> Result<Settings, String> {
    match paths::harness_home() {
        Some(home) => load_from(&home.join("settings.json")),
        None => Ok(Settings::default()),
    }
}

pub fn load_from(path: &Path) -> Result<Settings, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text)
            .map_err(|error| format!("{} has an error: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(error) => Err(format!("could not read {}: {error}", path.display())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_values_take_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        assert_eq!(load_from(&path).unwrap(), Settings::default());
        assert!(
            Settings::default()
                .updates
                .endpoint
                .unwrap()
                .ends_with("/releases/latest/download/latest.json")
        );

        std::fs::write(
            &path,
            r#"{"updates": {"endpoint": "https://example.test/latest.json"}}"#,
        )
        .unwrap();
        let settings = load_from(&path).unwrap();
        assert_eq!(
            settings.updates.endpoint.as_deref(),
            Some("https://example.test/latest.json")
        );
        assert_eq!(settings.updates.check_delay_seconds, 600);
        assert_eq!(settings.agents.idle_stop_seconds, 300);

        std::fs::write(&path, r#"{"updates": {"checkDelaySecond": 5}}"#).unwrap();
        assert!(load_from(&path).is_ok(), "unknown keys are ignored for now");
    }
}
