//! A damaged settings file must not quietly drop the user's Deny rules, so the last settings
//! that loaded stay beside it and take over until the file is mended.

use std::path::Path;

use harness_contracts::Settings;

const NAME: &str = "settings.last-good.json";

/// The settings to start with, and what is wrong when they are not the ones in the file.
pub fn load_for_start(home: &Path) -> (Settings, Option<String>) {
    let error = match super::load_from(&home.join("settings.json")) {
        Ok(settings) => {
            keep(home, &settings);
            return (settings, None);
        }
        Err(error) => error,
    };
    let kept = home.join(NAME);
    match super::load_from(&kept) {
        Ok(settings) if kept.is_file() => (
            settings,
            Some(format!(
                "{error}. Harness uses the last settings that loaded until you mend the file."
            )),
        ),
        _ => {
            // Nothing says what the user had denied, so every thread asks first.
            let mut settings = Settings::default();
            settings.threads.default_trust = harness_contracts::Trust::Ask;
            (
                settings,
                Some(format!(
                    "{error}. Harness uses its default settings until you mend the file."
                )),
            )
        }
    }
}

/// The settings now, or the last ones that loaded when the file is damaged.
pub(crate) fn load_or_last_good(home: &Path) -> Result<Settings, String> {
    super::load_from(&home.join("settings.json")).or_else(|_| super::load_from(&home.join(NAME)))
}

/// Remembers settings that loaded, for a start when the file does not.
pub fn keep(home: &Path, settings: &Settings) {
    if !home.is_dir() {
        return;
    }
    let result = serde_json::to_vec_pretty(settings)
        .map_err(|error| error.to_string())
        .and_then(|text| {
            crate::atomic::replace(&home.join(NAME), &text, true).map_err(|error| error.to_string())
        });
    if let Err(error) = result {
        crate::log::note(format!("Could not keep a copy of the settings: {error}"));
    }
}

#[test]
fn a_damaged_file_starts_with_the_last_settings_that_loaded() {
    use harness_contracts::{CommandCategory::Delete, CommandPermission::Deny, Trust};
    let home = tempfile::tempdir().unwrap();
    let file = home.path().join("settings.json");
    std::fs::write(&file, "{").unwrap();
    let (settings, problem) = load_for_start(home.path());
    assert_eq!(settings.threads.default_trust, Trust::Ask);
    assert!(problem.unwrap().contains("default settings"));

    std::fs::write(&file, r#"{"gate":{"permissions":{"delete":"deny"}}}"#).unwrap();
    assert_eq!(load_for_start(home.path()).1, None);
    std::fs::write(&file, "{").unwrap();
    let (settings, problem) = load_for_start(home.path());
    assert_eq!(settings.gate.permissions[&Delete], Deny);
    assert!(problem.unwrap().contains("last settings"));
}
