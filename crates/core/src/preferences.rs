//! Lucas's preferences in his own words: how he wants work split between agents and models.
//! The main agent gets them with its first message and again whenever he changes them.

use std::path::{Path, PathBuf};

pub fn path(home: &Path) -> PathBuf {
    home.join("preferences.md")
}

/// The text, or empty when there is no file yet.
pub fn read(home: &Path) -> String {
    std::fs::read_to_string(path(home)).unwrap_or_default()
}

pub fn write(home: &Path, text: &str) -> Result<(), String> {
    std::fs::create_dir_all(home).map_err(|error| error.to_string())?;
    std::fs::write(path(home), text).map_err(|error| error.to_string())
}

/// What goes in front of Lucas's message when the preferences are new to the agent.
pub fn for_prompt(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| {
        format!(
            "Lucas's preferences, in his own words (preferences.md). Follow them when you pick roles, providers and models for workers; they win over your own habits but not over the gate:\n\n{text}"
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_preferences_add_nothing_and_saved_ones_come_back() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(read(home.path()), "");
        assert_eq!(for_prompt("  \n"), None);
        write(home.path(), "UI work to Claude.").unwrap();
        assert!(
            for_prompt(&read(home.path()))
                .unwrap()
                .ends_with("UI work to Claude.")
        );
    }
}
