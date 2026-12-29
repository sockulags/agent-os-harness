//! Spec 48 to 50: one key of a settings file changed after a check, logged, and undone.

use std::io::Write;
use std::path::{Path, PathBuf};

use harness_contracts::{SettingChange, SettingScope, SettingValue, Settings, SettingsPage};
use serde_json::{Map, Value};

use crate::clock;
use crate::settings::read_value as read_file;

mod fields;
mod page;
mod permissions;
use permissions::overlaps;

// A change and its log entry share one sequence across all desktop sessions.
static SETTINGS_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

const LOG: &str = "settings-log.jsonl";
const LOCK_LIST: &str = "settings.lockedKeys";
const AGENT_LOCK_LIST: &str = "settings.agentLockedKeys";

/// What to change.
pub struct ChangeRequest<'a> {
    pub scope: SettingScope,
    /// The thread's project; needed for the project scope.
    pub project: Option<&'a Path>,
    pub key: &'a str,
    /// `null` removes the key from the file, so the default or the global value applies again.
    pub value: Value,
    pub reason: &'a str,
    /// The thread whose main agent asks; none for the user.
    pub thread: Option<String>,
}

pub use harness_contracts::LoggedChange;

/// The settings files under one Harness home folder and their log.
pub struct SettingsFiles {
    home: PathBuf,
}

impl SettingsFiles {
    pub fn new(home: impl Into<PathBuf>) -> Self {
        Self { home: home.into() }
    }

    pub fn global(&self) -> PathBuf {
        self.home.join("settings.json")
    }

    fn log_file(&self) -> PathBuf {
        self.home.join(LOG)
    }

    fn file_for(&self, scope: SettingScope, project: Option<&Path>) -> Result<PathBuf, String> {
        match (scope, project) {
            (SettingScope::Global, _) => Ok(self.global()),
            (SettingScope::Project, Some(project)) => Ok(crate::settings::project_file(project)),
            (SettingScope::Project, None) => {
                Err("this thread has no project, so there is no project settings file".into())
            }
        }
    }

    /// Changes one key after checking the file still reads as settings, then logs it.
    pub fn change(&self, request: ChangeRequest<'_>) -> Result<SettingChange, String> {
        self.change_if_source(request, None)
    }

    pub(crate) fn change_if_source(
        &self,
        request: ChangeRequest<'_>,
        expected: Option<&harness_contracts::AgentOsSettings>,
    ) -> Result<SettingChange, String> {
        let _write = SETTINGS_WRITE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let key = request.key.trim();
        self.check_unlocked(key)?;
        if let Some(expected) = expected
            && &crate::settings::load_from(&self.global())?.agent_os != expected
        {
            return Err(
                "The Agent OS source changed during the download. Reopen Settings and try again."
                    .into(),
            );
        }
        if request.thread.is_some() {
            self.check_open_to_agent(key)?;
        }
        if request.reason.trim().is_empty() {
            return Err("say why: the reason goes into the settings log".into());
        }
        if request.scope == SettingScope::Project
            && (key == "gate.permissions" || key.starts_with("gate.permissions."))
        {
            return Err(
                "Command permissions apply across projects. Change them in Settings.".into(),
            );
        }
        let file = self.file_for(request.scope, request.project)?;
        let before = write_key(&file, key, request.value)?;
        let after = read_key(&file, key)?;
        let logged = self.append(SettingChange {
            id: 0,
            at: clock::now_utc(),
            thread: request.thread,
            scope: request.scope,
            file: file.display().to_string(),
            key: key.to_owned(),
            before: before.as_ref().map(Value::to_string),
            after: after.map(|value| value.to_string()),
            reason: request.reason.trim().to_owned(),
            undoes: None,
        });
        if logged.is_err() && (expected.is_some() || overlaps(key, "gate.permissions")) {
            write_key(&file, key, before.unwrap_or(Value::Null))?;
        }
        logged
    }

    /// Writes back the value from before change `id`, as a new line naming it.
    pub fn undo(&self, id: u64, thread: Option<String>) -> Result<SettingChange, String> {
        let _write = SETTINGS_WRITE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let log = self.log()?;
        let entry = log
            .iter()
            .find(|entry| entry.change.id == id)
            .ok_or_else(|| format!("there is no settings change {id}"))?;
        if let Some(by) = entry.undone_by {
            return Err(format!("change {id} was undone already, by change {by}"));
        }
        if let Some(later) = log.iter().find(|later| {
            later.change.id > id
                && later.change.file == entry.change.file
                && overlaps(&later.change.key, &entry.change.key)
        }) {
            return Err(format!(
                "`{}` changed again after change {id}, in change {}; undo that one first",
                entry.change.key, later.change.id
            ));
        }
        let original = &entry.change;
        self.check_unlocked(&original.key)?;
        if thread.is_some() {
            self.check_open_to_agent(&original.key)?;
        }
        let file = PathBuf::from(&original.file);
        let value = match &original.before {
            Some(text) => serde_json::from_str(text)
                .map_err(|error| format!("the log line {id} is damaged: {error}"))?,
            None => Value::Null,
        };
        let before = write_key(&file, &original.key, value)?;
        let after = read_key(&file, &original.key)?;
        self.append(SettingChange {
            id: 0,
            at: clock::now_utc(),
            thread,
            scope: original.scope,
            file: original.file.clone(),
            key: original.key.clone(),
            before: before.map(|value| value.to_string()),
            after: after.map(|value| value.to_string()),
            reason: format!("undo of change {id}"),
            undoes: Some(id),
        })
    }

    /// Every logged change, oldest first, with whether it can still be undone.
    pub fn log(&self) -> Result<Vec<LoggedChange>, String> {
        let path = self.log_file();
        let text = match std::fs::read_to_string(&path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
            Err(error) => return Err(format!("could not read {}: {error}", path.display())),
        };
        let changes: Vec<SettingChange> = text
            .lines()
            .filter(|line| !line.trim().is_empty())
            .map(|line| {
                serde_json::from_str(line)
                    .map_err(|error| format!("{} has a damaged line: {error}", path.display()))
            })
            .collect::<Result<_, _>>()?;
        Ok(changes
            .iter()
            .map(|change| {
                let undone_by = changes
                    .iter()
                    .find(|later| later.undoes == Some(change.id))
                    .map(|later| later.id);
                let touched_later = changes.iter().any(|later| {
                    later.id > change.id
                        && later.file == change.file
                        && overlaps(&later.key, &change.key)
                });
                LoggedChange {
                    change: change.clone(),
                    can_undo: undone_by.is_none() && !touched_later && change.undoes.is_none(),
                    undone_by,
                }
            })
            .collect())
    }

    /// Grows with every logged change, so an open thread can tell the settings changed.
    pub fn stamp(&self) -> u64 {
        std::fs::metadata(self.log_file()).map_or(0, |meta| meta.len())
    }

    /// The dotted keys the project's `.harness/settings.json` sets.
    pub fn project_keys(project: &Path) -> Result<Vec<String>, String> {
        let mut keys = Vec::new();
        leaves(
            &read_file(&crate::settings::project_file(project))?,
            "",
            &mut keys,
        );
        Ok(keys)
    }

    fn append(&self, mut change: SettingChange) -> Result<SettingChange, String> {
        let path = self.log_file();
        change.id = self.log()?.len() as u64 + 1;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|error| format!("could not open {}: {error}", path.display()))?;
        let line = serde_json::to_string(&change)
            .map_err(|error| format!("could not encode the change: {error}"))?;
        writeln!(file, "{line}")
            .and_then(|()| file.sync_all())
            .map_err(|error| format!("could not write {}: {error}", path.display()))?;
        Ok(change)
    }
}

/// What the user types on the settings page: JSON, or else plain text taken as a string.
pub fn typed_value(text: &str) -> Value {
    serde_json::from_str(text.trim()).unwrap_or_else(|_| Value::String(text.trim().to_owned()))
}

fn leaves(value: &Value, prefix: &str, keys: &mut Vec<String>) {
    match value.as_object() {
        Some(object) if !object.is_empty() => {
            for (name, child) in object {
                let key = if prefix.is_empty() {
                    name.clone()
                } else {
                    format!("{prefix}.{name}")
                };
                leaves(child, &key, keys);
            }
        }
        _ if !prefix.is_empty() => keys.push(prefix.to_owned()),
        _ => {}
    }
}

fn segments(key: &str) -> Result<Vec<&str>, String> {
    let parts: Vec<&str> = key.split('.').collect();
    if key.is_empty() || parts.iter().any(|part| part.is_empty()) {
        return Err(format!(
            "`{key}` is not a settings key; use a dotted path such as roles.builder.provider"
        ));
    }
    Ok(parts)
}

fn get<'a>(value: &'a Value, parts: &[&str]) -> Option<&'a Value> {
    parts.iter().try_fold(value, |value, part| value.get(part))
}

fn read_key(file: &Path, key: &str) -> Result<Option<Value>, String> {
    Ok(get(&read_file(file)?, &segments(key)?).cloned())
}

/// A pattern that cannot be read would stop every thread, so it is refused before it is saved.
/// Other keys can still change while an older file holds a bad one.
fn check_patterns(gate: &harness_contracts::GateSettings, key: &str) -> Result<(), String> {
    for (name, patterns) in [
        ("gate.confirmPatterns", &gate.confirm_patterns),
        ("gate.workerRefusePatterns", &gate.worker_refuse_patterns),
    ] {
        if !overlaps(key, name) {
            continue;
        }
        for pattern in patterns {
            regex::Regex::new(pattern).map_err(|error| {
                // The first lines draw the pattern again. The last one says what is wrong.
                let error = error.to_string();
                let reason = error.lines().last().unwrap_or_default();
                let reason = reason.trim_start_matches("error: ");
                format!(
                    "`{pattern}` is not a valid regular expression: {reason}. Nothing was saved."
                )
            })?;
        }
    }
    Ok(())
}

/// Writes a value that Squad sets once by itself, and that the user has not changed yet. It is not
/// a change to undo, so the log says nothing.
pub(crate) fn settle(file: &Path, key: &str, value: Value) -> Result<(), String> {
    let _write = SETTINGS_WRITE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    write_key(file, key, value).map(drop)
}

/// Sets or removes the key, checks the result, writes the file, and returns the value before.
fn write_key(file: &Path, key: &str, value: Value) -> Result<Option<Value>, String> {
    let parts = segments(key)?;
    let mut document = read_file(file)?;
    let before = get(&document, &parts).cloned();
    if value.is_null() {
        remove(&mut document, &parts);
    } else {
        set(&mut document, &parts, value.clone())?;
    }
    let settings: Settings = serde_json::from_value(document.clone())
        .map_err(|error| format!("`{key}` cannot be {value}: {error}"))?;
    crate::settings::validate_routes(&settings)?;
    check_patterns(&settings.gate, key)?;
    // The schema ignores keys it does not know; a key that does not come back after reading
    // the settings is one it does not know.
    if !value.is_null() {
        let read_back = serde_json::to_value(&settings)
            .map_err(|error| format!("could not encode the settings: {error}"))?;
        // Old local sources often contain only "path". Accept omitted optional
        // fields on undo without silently accepting misspelled keys.
        let actual = get(&read_back, &parts);
        let partial_source = key == "agentOs"
            && value.as_object().is_some_and(|fields| {
                fields
                    .iter()
                    .all(|(field, v)| actual.and_then(|a| a.get(field)) == Some(v))
            });
        if !partial_source && actual != Some(&value) {
            return Err(format!(
                "`{key}` is not a setting Harness knows, or cannot hold {value}"
            ));
        }
    }
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    }
    let text = serde_json::to_string_pretty(&document)
        .map_err(|error| format!("could not encode the settings: {error}"))?;
    let temporary = file.with_extension("json.tmp");
    std::fs::write(&temporary, format!("{text}\n"))
        .and_then(|()| std::fs::rename(&temporary, file))
        .map_err(|error| format!("could not write {}: {error}", file.display()))?;
    Ok(before)
}

fn set(document: &mut Value, parts: &[&str], value: Value) -> Result<(), String> {
    let (last, parents) = parts.split_last().expect("segments are never empty");
    let mut here = document;
    for part in parents {
        if !here.is_object() {
            return Err(format!("`{part}` is not a section that holds keys"));
        }
        here = here
            .as_object_mut()
            .expect("checked above")
            .entry(part.to_string())
            .or_insert_with(|| Value::Object(Map::new()));
        if here.is_null() {
            *here = Value::Object(Map::new());
        }
    }
    match here.as_object_mut() {
        Some(object) => {
            object.insert(last.to_string(), value);
            Ok(())
        }
        None => Err(format!("`{last}` sits under a value that is not a section")),
    }
}

/// Removes the key and any section it leaves empty.
fn remove(document: &mut Value, parts: &[&str]) {
    let Some((first, rest)) = parts.split_first() else {
        return;
    };
    let Some(object) = document.as_object_mut() else {
        return;
    };
    if rest.is_empty() {
        object.remove(*first);
        return;
    }
    if let Some(child) = object.get_mut(*first) {
        remove(child, rest);
        if child.as_object().is_some_and(Map::is_empty) {
            object.remove(*first);
        }
    }
}

#[cfg(test)]
mod tests;
