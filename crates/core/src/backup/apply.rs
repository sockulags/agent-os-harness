//! Moves a checked backup into place. What is new is moved in whole. What replaces something
//! of this computer's is written only after a copy of the old one is safe. Stopping anywhere
//! leaves every old conversation and file, and the same backup can be imported again.

use std::path::{Path, PathBuf};

use harness_contracts::{Automations, ImportChoices, ImportDone, ImportState, SettingScope};
use serde_json::Value;

use super::stage::{Staged, exists, state};
use super::{children, compare, schedules};
use crate::settings_change::{ChangeRequest, SettingsFiles};

/// Where old files go, in the Harness home.
const KEPT: &str = "before-import";

/// Copies this computer's files aside before they are replaced.
struct Keep {
    home: PathBuf,
    folder: PathBuf,
}

impl Keep {
    fn new(home: &Path) -> Self {
        let stamp = crate::clock::now_utc().replace([':', '.'], "-");
        Self {
            home: home.to_owned(),
            folder: home.join(KEPT).join(stamp),
        }
    }

    fn copy(&self, path: &Path) -> Result<(), String> {
        let name = path
            .strip_prefix(&self.home)
            .map_err(|error| error.to_string())?;
        copy_all(path, &self.folder.join(name))
            .map_err(|error| format!("Could not keep the old {}: {error}", name.display()))
    }
}

fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
    let data = from.symlink_metadata()?;
    if data.is_dir() {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            copy_all(&entry.path(), &to.join(entry.file_name()))?;
        }
    } else if data.is_file() {
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(from, to)?;
        // Windows flushes only through a handle that may write, which a read-only file refuses.
        if let Ok(copy) = std::fs::File::options().write(true).open(to) {
            copy.sync_all()?;
        }
    }
    Ok(())
}

/// Moves what is missing here. A folder both sides have is filled up, and no file is replaced.
fn fill(from: &Path, to: &Path) -> Result<(), String> {
    if !exists(to) {
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        return std::fs::rename(from, to)
            .map_err(|error| format!("Could not add {}: {error}", to.display()));
    }
    if from.is_dir() && to.is_dir() && !to.is_symlink() {
        for (name, path) in children(from) {
            fill(&path, &to.join(name))?;
        }
    }
    Ok(())
}

/// Brings the backup in. `save` changes the schedules through whoever owns them now.
pub fn apply(
    home: &Path,
    staged: Staged,
    choices: ImportChoices,
    save: impl FnOnce(&mut dyn FnMut(&mut Automations)) -> Result<(), String>,
) -> Result<ImportDone, String> {
    apply_steps(home, staged, choices, save, &mut |_| Ok(()))
}

/// `step` runs before each part, so a test can stop there.
pub(super) fn apply_steps(
    home: &Path,
    staged: Staged,
    choices: ImportChoices,
    save: impl FnOnce(&mut dyn FnMut(&mut Automations)) -> Result<(), String>,
    step: &mut dyn FnMut(&str) -> Result<(), String>,
) -> Result<ImportDone, String> {
    let stage = staged.folder.path();
    let keep = Keep::new(home);
    let mut done = ImportDone::default();
    let trust = crate::settings::load_from(&home.join("settings.json"))?
        .threads
        .default_trust;

    // Attachments first, so a conversation never arrives without them.
    // A package that is here already stays exactly as it is.
    step("packages")?;
    for (name, path) in children(&stage.join("packages")) {
        let here = home.join("packages").join(name);
        if !exists(&here) {
            fill(&path, &here)?;
        }
    }
    for part in ["media", "project-files", "project-memory"] {
        step(part)?;
        fill_each(&stage.join(part), &home.join(part))?;
    }
    for meta in &staged.conversations {
        step("thread")?;
        let to = home.join("threads").join(&meta.id);
        if !exists(&to) {
            fill(&stage.join("threads").join(&meta.id), &to)?;
            done.conversations += 1;
        }
    }

    step("projects.json")?;
    super::projects::merge(home, &staged.projects)?;

    step("skills")?;
    staged
        .skills
        .apply(home, choices.skills, &mut |path| keep.copy(path))?;

    let mut files = vec![("preferences.md", choices.preferences)];
    if staged.theme {
        files.push(("theme.json", choices.settings));
    }
    for (name, replace) in files {
        step(name)?;
        let (theirs, here) = (stage.join(name), home.join(name));
        let replaces = match state(&theirs, &here) {
            ImportState::Nothing => continue,
            ImportState::New => exists(&here),
            ImportState::Different if replace => true,
            ImportState::Different => continue,
        };
        if replaces {
            keep.copy(&here)?;
        }
        let bytes = std::fs::read(&theirs).map_err(|error| error.to_string())?;
        crate::atomic::replace(&here, &bytes, true)
            .map_err(|error| format!("Could not write {name}: {error}"))?;
    }

    step("settings.json")?;
    settings(home, stage, choices, &keep, &mut done, step)?;

    step("automations.json")?;
    if !staged.schedules.is_empty() {
        let file = crate::automations::path(home);
        if exists(&file) {
            keep.copy(&file)?;
        }
        save(&mut |all| schedules::merge(all, &staged.schedules, choices.schedules, trust))?;
    }
    if keep.folder.is_dir() {
        done.old_files = Some(keep.folder.display().to_string());
    }
    Ok(done)
}

/// Each entry on its own, since the folder around them is usually there already.
fn fill_each(from: &Path, to: &Path) -> Result<(), String> {
    children(from)
        .into_iter()
        .try_for_each(|(name, path)| fill(&path, &to.join(name)))
}

/// Each key goes through the same check and log as a change on the Settings page, so the log
/// shows it and Undo takes it back. Keys the user locked stay.
fn settings(
    home: &Path,
    stage: &Path,
    choices: ImportChoices,
    keep: &Keep,
    done: &mut ImportDone,
    step: &mut dyn FnMut(&str) -> Result<(), String>,
) -> Result<(), String> {
    let Some(found) = compare::settings(home, stage)? else {
        return Ok(());
    };
    let ordinary = choices.settings || !found.has_own;
    let chosen: Vec<_> = found
        .changes
        .into_iter()
        .filter(|change| {
            if change.guarded {
                choices.guarded
            } else {
                ordinary
            }
        })
        .collect();
    let files = SettingsFiles::new(home);
    if !chosen.is_empty() && exists(&files.global()) {
        keep.copy(&files.global())?;
    }
    for change in chosen {
        step("setting")?;
        let result = files.change(ChangeRequest {
            scope: SettingScope::Global,
            project: None,
            key: &change.key,
            value: change.value.unwrap_or(Value::Null),
            reason: "Imported from a backup",
            thread: None,
        });
        if let Err(error) = result {
            done.notes
                .push(format!("{} stays as it was: {error}", change.key));
        }
    }
    Ok(())
}
