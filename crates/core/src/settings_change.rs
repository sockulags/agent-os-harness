//! Spec 48 to 50: one key of a settings file changed after a check, logged, and undone.

use std::io::Write;
use std::path::{Path, PathBuf};

use harness_contracts::{SettingChange, SettingScope, SettingValue, Settings, SettingsPage};
use serde_json::{Map, Value};

use crate::clock;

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
    /// The thread whose main agent asks; none for Lucas.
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
            (SettingScope::Project, Some(project)) => {
                Ok(project.join(".harness").join("settings.json"))
            }
            (SettingScope::Project, None) => {
                Err("this thread has no project, so there is no project settings file".into())
            }
        }
    }

    /// Changes one key after checking the file still reads as settings, then logs it.
    pub fn change(&self, request: ChangeRequest<'_>) -> Result<SettingChange, String> {
        let _write = SETTINGS_WRITE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let key = request.key.trim();
        self.check_unlocked(key)?;
        if request.thread.is_some() {
            self.check_open_to_agent(key)?;
        }
        if request.reason.trim().is_empty() {
            return Err("say why: the reason goes into the settings log".into());
        }
        let file = self.file_for(request.scope, request.project)?;
        let before = write_key(&file, key, request.value)?;
        let after = read_key(&file, key)?;
        self.append(SettingChange {
            id: 0,
            at: clock::now_utc(),
            thread: request.thread,
            scope: request.scope,
            file: file.display().to_string(),
            key: key.to_owned(),
            before: before.map(|value| value.to_string()),
            after: after.map(|value| value.to_string()),
            reason: request.reason.trim().to_owned(),
            undoes: None,
        })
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
                && later.change.key == entry.change.key
        }) {
            return Err(format!(
                "`{}` changed again after change {id}, in change {}; undo that one first",
                entry.change.key, later.change.id
            ));
        }
        let original = &entry.change;
        self.check_unlocked(&original.key)?;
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
                    later.id > change.id && later.file == change.file && later.key == change.key
                });
                LoggedChange {
                    change: change.clone(),
                    can_undo: undone_by.is_none() && !touched_later && change.undoes.is_none(),
                    undone_by,
                }
            })
            .collect())
    }

    /// Spec 53: the effective global settings key by key, and the log newest first.
    pub fn page(&self) -> Result<SettingsPage, String> {
        let file = read_file(&self.global())?;
        let settings = crate::settings::load_from(&self.global())?;
        let effective = serde_json::to_value(&settings)
            .map_err(|error| format!("could not encode the settings: {error}"))?;
        let mut keys = Vec::new();
        leaves(&effective, "", &mut keys);
        let mut locked = settings.settings.locked_keys.clone();
        locked.push(LOCK_LIST.into());
        let values = keys
            .into_iter()
            .map(|key| {
                let parts: Vec<&str> = key.split('.').collect();
                SettingValue {
                    value: get(&effective, &parts)
                        .map(Value::to_string)
                        .unwrap_or_default(),
                    in_file: get(&file, &parts).is_some(),
                    locked: locked
                        .iter()
                        .any(|lock| key == lock.as_str() || key.starts_with(&format!("{lock}."))),
                    key,
                }
            })
            .collect();
        let mut log = self.log()?;
        log.reverse();
        Ok(SettingsPage {
            global_file: self.global().display().to_string(),
            log_file: self.log_file().display().to_string(),
            values,
            log,
        })
    }

    /// Grows with every logged change, so an open thread can tell the settings changed.
    pub fn stamp(&self) -> u64 {
        std::fs::metadata(self.log_file()).map_or(0, |meta| meta.len())
    }

    /// The dotted keys the project's `.harness/settings.json` sets.
    pub fn project_keys(project: &Path) -> Result<Vec<String>, String> {
        let mut keys = Vec::new();
        leaves(
            &read_file(&project.join(".harness").join("settings.json"))?,
            "",
            &mut keys,
        );
        Ok(keys)
    }

    fn check_unlocked(&self, key: &str) -> Result<(), String> {
        let settings = crate::settings::load_from(&self.global())?;
        let mut locked = settings.settings.locked_keys;
        locked.push(LOCK_LIST.into());
        match locked
            .iter()
            .find(|lock| key == lock.as_str() || key.starts_with(&format!("{lock}.")))
        {
            Some(lock) => Err(format!(
                "`{key}` is locked (setting settings.lockedKeys has `{lock}`); Lucas changes it himself"
            )),
            None => Ok(()),
        }
    }

    /// Spec 49, rev 6: keys only Lucas changes, so an agent cannot loosen its own gate.
    fn check_open_to_agent(&self, key: &str) -> Result<(), String> {
        let settings = crate::settings::load_from(&self.global())?;
        let mut locked = settings.settings.agent_locked_keys;
        locked.push(AGENT_LOCK_LIST.into());
        locked.push("roles.allowedProviders".into());
        match locked.iter().find(|lock| {
            key == lock.as_str()
                || key.starts_with(&format!("{lock}."))
                || lock.starts_with(&format!("{key}."))
        }) {
            Some(lock) => Err(format!(
                "`{key}` is only Lucas's to change (setting settings.agentLockedKeys has `{lock}`); ask him with ask_user, saying what you would change and why"
            )),
            None => Ok(()),
        }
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

fn read_file(path: &Path) -> Result<Value, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text)
            .map_err(|error| format!("{} has an error: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Value::Object(Map::new())),
        Err(error) => Err(format!("could not read {}: {error}", path.display())),
    }
}

/// What Lucas types on the settings page: JSON, or else plain text taken as a string.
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
    // The schema ignores keys it does not know; a key that does not come back after reading
    // the settings is one it does not know.
    if !value.is_null() {
        let read_back = serde_json::to_value(&settings)
            .map_err(|error| format!("could not encode the settings: {error}"))?;
        if get(&read_back, &parts) != Some(&value) {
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
mod tests {
    use super::*;

    fn request<'a>(key: &'a str, value: Value) -> ChangeRequest<'a> {
        ChangeRequest {
            scope: SettingScope::Global,
            project: None,
            key,
            value,
            reason: "testing",
            thread: Some("t1".into()),
        }
    }

    fn file(path: &Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn agent_cannot_clear_parent_or_replace_provider_policy() {
        let home = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());
        for key in ["roles", "roles.allowedProviders"] {
            let error = files.change(request(key, Value::Null)).unwrap_err();
            assert!(error.contains("only Lucas"), "{error}");
        }
        let mut edit = request(
            "roles.allowedProviders",
            serde_json::json!(["codex", "codex"]),
        );
        edit.thread = None;
        assert!(files.change(edit).is_err());
        assert!(!files.global().exists());
    }

    #[test]
    fn a_change_is_checked_written_logged_and_undone() {
        let home = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());

        let change = files
            .change(request("workers.maxParallel", serde_json::json!(4)))
            .unwrap();
        assert_eq!(change.id, 1);
        assert_eq!(change.before, None);
        assert_eq!(change.after.as_deref(), Some("4"));
        assert_eq!(
            file(&files.global()),
            serde_json::json!({"workers": {"maxParallel": 4}})
        );
        let settings = crate::settings::load_from(&files.global()).unwrap();
        assert_eq!(settings.workers.max_parallel, 4);

        files
            .change(request(
                "roles.builder.provider",
                serde_json::json!("codex"),
            ))
            .unwrap();
        let undone = files.undo(1, None).unwrap();
        assert_eq!(undone.undoes, Some(1));
        assert_eq!(undone.thread, None);
        assert_eq!(
            file(&files.global()),
            serde_json::json!({"roles": {"builder": {"provider": "codex"}}})
        );

        let log = files.log().unwrap();
        assert_eq!(log.len(), 3);
        assert!(!log[0].can_undo);
        assert_eq!(log[0].undone_by, Some(3));
        assert!(log[1].can_undo);
        assert!(
            !log[2].can_undo,
            "an undo is not undone; change the value again"
        );
        assert!(files.undo(1, None).unwrap_err().contains("undone already"));
    }

    #[test]
    fn undo_is_refused_once_the_key_changed_again() {
        let home = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());
        files
            .change(request("checks.tailLines", serde_json::json!(10)))
            .unwrap();
        files
            .change(request("checks.tailLines", serde_json::json!(20)))
            .unwrap();
        let error = files.undo(1, None).unwrap_err();
        assert!(error.contains("in change 2"), "{error}");
        files.undo(2, None).unwrap();
        assert_eq!(
            file(&files.global()),
            serde_json::json!({"checks": {"tailLines": 10}})
        );
    }

    #[test]
    fn the_agent_cannot_loosen_its_own_gate_but_lucas_can() {
        let home = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());
        for key in [
            "gate.confirmPatterns",
            "gate",
            "roles.reviewerOtherProvider",
            "settings.agentLockedKeys",
        ] {
            let error = files
                .change(request(key, serde_json::json!([])))
                .unwrap_err();
            assert!(error.contains("only Lucas's"), "{key}: {error}");
        }
        assert!(files.log().unwrap().is_empty());

        let mut by_lucas = request("gate.confirmPatterns", serde_json::json!(["^npm publish"]));
        by_lucas.thread = None;
        files.change(by_lucas).unwrap();
        files
            .change(request(
                "roles.builder.provider",
                serde_json::json!("codex"),
            ))
            .unwrap();
        assert_eq!(files.log().unwrap().len(), 2);
    }

    #[test]
    fn bad_values_unknown_and_locked_keys_change_nothing() {
        let home = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());
        for (key, value, expected) in [
            (
                "workers.maxParallel",
                serde_json::json!("many"),
                "cannot be",
            ),
            ("workers.maxParalel", serde_json::json!(3), "not a setting"),
            (
                "roles.builder.provdier",
                serde_json::json!("codex"),
                "not a setting",
            ),
            (
                "updates.endpoint",
                serde_json::json!("https://x.test"),
                "locked",
            ),
            ("mcp.port", serde_json::json!(1), "locked"),
            ("settings.lockedKeys", serde_json::json!([]), "locked"),
            ("workers..x", serde_json::json!(1), "not a settings key"),
        ] {
            let error = files.change(request(key, value)).unwrap_err();
            assert!(error.contains(expected), "{key}: {error}");
        }
        assert!(!files.global().exists());
        assert!(files.log().unwrap().is_empty());

        let mut no_reason = request("workers.maxParallel", serde_json::json!(2));
        no_reason.reason = " ";
        assert!(files.change(no_reason).unwrap_err().contains("say why"));
    }

    #[test]
    fn a_project_change_goes_to_the_project_file_and_null_removes_a_key() {
        let home = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());
        let mut change = request("checks.commands.test", serde_json::json!("cargo test"));
        change.scope = SettingScope::Project;
        change.project = Some(project.path());
        files.change(change).unwrap();
        let local = project.path().join(".harness").join("settings.json");
        assert_eq!(
            file(&local),
            serde_json::json!({"checks": {"commands": {"test": "cargo test"}}})
        );
        assert!(!files.global().exists());

        let mut clear = request("checks.commands.test", Value::Null);
        clear.scope = SettingScope::Project;
        clear.project = Some(project.path());
        let cleared = files.change(clear).unwrap();
        assert_eq!(cleared.after, None);
        assert_eq!(file(&local), serde_json::json!({}));

        let mut without = request("checks.tailLines", serde_json::json!(5));
        without.scope = SettingScope::Project;
        assert!(files.change(without).unwrap_err().contains("no project"));
    }

    #[test]
    fn the_stamp_grows_with_each_change_and_project_keys_are_dotted() {
        let home = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());
        assert_eq!(files.stamp(), 0);
        files
            .change(ChangeRequest {
                scope: SettingScope::Project,
                project: Some(project.path()),
                ..request("checks.commands.test", Value::from("pnpm test"))
            })
            .unwrap();
        let first = files.stamp();
        assert!(first > 0);
        files
            .change(request("workers.maxParallel", Value::from(2)))
            .unwrap();
        assert!(files.stamp() > first);
        assert_eq!(
            SettingsFiles::project_keys(project.path()).unwrap(),
            ["checks.commands.test"]
        );
    }

    #[test]
    fn the_page_lists_every_key_marks_the_file_and_locks_and_shows_the_log_newest_first() {
        let home = tempfile::tempdir().unwrap();
        let files = SettingsFiles::new(home.path());
        files
            .change(request("workers.maxParallel", Value::from(2)))
            .unwrap();
        files
            .change(request("workers.maxParallel", Value::from(3)))
            .unwrap();
        let page = files.page().unwrap();
        let value = |key: &str| page.values.iter().find(|value| value.key == key).unwrap();
        assert_eq!(value("workers.maxParallel").value, "3");
        assert!(value("workers.maxParallel").in_file);
        assert!(!value("workers.waitSeconds").in_file);
        assert!(value("mcp.port").locked);
        assert!(value("settings.lockedKeys").locked);
        let ids: Vec<(u64, bool)> = page
            .log
            .iter()
            .map(|line| (line.change.id, line.can_undo))
            .collect();
        assert_eq!(ids, [(2, true), (1, false)]);
    }

    #[test]
    fn typed_text_is_json_or_a_string() {
        assert_eq!(typed_value("3"), Value::from(3));
        assert_eq!(typed_value("pnpm test"), Value::from("pnpm test"));
        assert_eq!(typed_value("[\"a\"]"), serde_json::json!(["a"]));
        assert_eq!(typed_value("null"), Value::Null);
    }
}
