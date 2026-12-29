//! Add-ons: what the user can add to the work with code. The base knows them only by this list,
//! never by name, so one that is off leaves no trace in the app or in what agents are told. Add-ons
//! come with Squad and run no code from elsewhere.

use std::path::{Path, PathBuf};

use harness_contracts::{AddonsSettings, Settings};
use serde_json::{Value, json};

pub mod hands_free;
pub mod slides;

/// What one add-on brings to the agents. What it brings to the window is in
/// `apps/desktop/src/addons`.
pub(crate) struct Addon {
    pub on: fn(&AddonsSettings) -> bool,
    /// The skill's name and its SKILL.md.
    pub skill: Option<(&'static str, &'static str)>,
    /// A file beside the skill's instructions, read only when it is needed.
    pub resource: fn(home: &Path, file: &str) -> Option<Result<String, String>>,
    /// The tools of the main agent, and what the thread says about each, once and several times.
    pub tools: fn() -> Vec<Value>,
    pub said: &'static [(&'static str, (&'static str, &'static str))],
    pub call: fn(home: &Path, root: &Path, tool: &str, args: &Value) -> Result<String, String>,
    /// The user's own file in this add-on that a whole path names.
    pub file: fn(home: &Path, path: &str) -> Option<PathBuf>,
}

impl Addon {
    /// Whether the skill of that name comes with this add-on.
    pub fn named(&self, skill: &str) -> bool {
        self.skill.is_some_and(|(name, _)| name == skill)
    }
}

pub(crate) const ALL: &[Addon] = &[slides::ADDON, hands_free::ADDON];

/// The add-ons as the user has set them. A damaged settings file changes nothing.
pub fn chosen(home: &Path) -> AddonsSettings {
    crate::settings::load_or_last_good(home)
        .unwrap_or_default()
        .addons
}

pub(crate) fn is_on(addon: &Addon, home: &Path) -> bool {
    (addon.on)(&chosen(home))
}

pub(crate) fn on(home: &Path) -> impl Iterator<Item = &'static Addon> {
    let chosen = chosen(home);
    ALL.iter().filter(move |addon| (addon.on)(&chosen))
}

pub(crate) fn off(home: &Path) -> Vec<&'static Addon> {
    let chosen = chosen(home);
    ALL.iter().filter(|addon| !(addon.on)(&chosen)).collect()
}

/// The add-on whose tool this is, on or off.
pub(crate) fn owner(tool: &str) -> Option<&'static Addon> {
    ALL.iter()
        .find(|addon| addon.said.iter().any(|(name, _)| *name == tool))
}

/// What a thread says about a call. Old threads keep their words when the add-on is off.
pub(crate) fn said(tool: &str) -> Option<(&'static str, &'static str)> {
    owner(tool)?
        .said
        .iter()
        .find(|(name, _)| *name == tool)
        .map(|(_, words)| *words)
}

pub(crate) fn file(home: &Path, path: &str) -> Option<PathBuf> {
    ALL.iter()
        .find_map(|addon| Some((addon, (addon.file)(home, path)?)))
        .filter(|(addon, _)| is_on(addon, home))
        .map(|(_, file)| file)
}

/// Runs once, at the first start with add-ons. Someone who already used Squad keeps what was there
/// before it could be turned off. A new user starts with the base and chooses.
pub fn settle(home: &Path) -> Result<(), String> {
    let file = home.join("settings.json");
    if crate::settings::read_value(&file)?.get("addons").is_some() {
        return Ok(());
    }
    let used =
        std::fs::read_dir(home.join("threads")).is_ok_and(|mut threads| threads.next().is_some());
    let mut settings = Settings::default();
    settings.addons.slides = used;
    settings.addons.hands_free = used;
    crate::settings_change::settle(&file, "addons", json!(settings.addons))
}

#[cfg(test)]
mod tests;
