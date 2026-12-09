//! Where Harness keeps its own files.

use std::path::PathBuf;

/// `HARNESS_HOME` if set, else `.harness` in the user's home folder.
pub fn harness_home() -> Option<PathBuf> {
    match std::env::var_os("HARNESS_HOME") {
        Some(home) if !home.is_empty() => Some(PathBuf::from(home)),
        _ => std::env::home_dir().map(|home| home.join(".harness")),
    }
}

/// The matrix from the latest `harness probe`, which the app shows.
pub fn latest_probe() -> Option<PathBuf> {
    harness_home().map(|home| home.join("probe").join("latest.json"))
}

/// `{ "light": {..}, "dark": {..}, "radius": ".." }` of shadcn variable names; its values replace the preset's.
pub fn theme_override() -> Option<PathBuf> {
    harness_home().map(|home| home.join("theme.json"))
}
