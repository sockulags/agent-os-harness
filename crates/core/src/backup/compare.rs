//! Settings in a backup next to this computer's. Ordinary ones may come along together. Those
//! that decide what agents may do, or what starts, are shown one by one first.

use std::collections::BTreeMap;
use std::path::Path;

use harness_contracts::{GuardedSetting, Settings};
use serde_json::Value;

/// Sections that are one value: their parts are named by the user.
const WHOLE: [&str; 4] = ["pickers", "mcpServers", "projectServers", "agentOs"];

/// The keys a file sets, with their values as Harness reads them.
fn keys(file: &Value, settings: &Settings) -> Result<BTreeMap<String, Value>, String> {
    let read = serde_json::to_value(settings).map_err(|error| error.to_string())?;
    let mut found = BTreeMap::new();
    for (section, fields) in file.as_object().into_iter().flatten() {
        let Some(known) = read.get(section) else {
            continue;
        };
        if WHOLE.contains(&section.as_str()) {
            found.insert(section.clone(), known.clone());
            continue;
        }
        for field in fields
            .as_object()
            .into_iter()
            .flatten()
            .map(|(name, _)| name)
        {
            if let Some(value) = known.get(field) {
                found.insert(format!("{section}.{field}"), value.clone());
            }
        }
    }
    Ok(found)
}

/// A key this Harness does not list here counts as one that needs its own choice.
fn ordinary(key: &str) -> bool {
    let (section, field) = key.split_once('.').unwrap_or((key, ""));
    match section {
        "agents" | "probe" | "workers" | "resources" | "window" | "pickers" | "mcp" => true,
        // Preparing a checkout may run the project's Git hooks.
        "threads" => !matches!(field, "defaultTrust" | "prepareCheckout"),
        // These hosts may run code in pages an agent makes.
        "media" => field != "renderHosts",
        "roles" => !matches!(field, "allowedProviders" | "reserveModels"),
        "checks" => field == "tailLines",
        _ => false,
    }
}

/// One key to change. No value means the default again.
pub(super) struct Change {
    pub key: String,
    pub value: Option<Value>,
    pub guarded: bool,
    here: Value,
    theirs: Value,
}

pub(super) struct Difference {
    pub changes: Vec<Change>,
    /// This computer has settings of its own.
    pub has_own: bool,
    pub approved_projects: u32,
}

fn read(path: &Path) -> Result<(Value, Settings), String> {
    let settings = crate::settings::load_from(path)?;
    let file = match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| error.to_string())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Value::Null,
        Err(error) => return Err(error.to_string()),
    };
    Ok((file, settings))
}

/// None when the backup has no settings.
pub(super) fn settings(home: &Path, stage: &Path) -> Result<Option<Difference>, String> {
    let theirs = stage.join("settings.json");
    if !theirs.is_file() {
        return Ok(None);
    }
    let (file, settings) = read(&theirs)?;
    let theirs = keys(&file, &settings)?;
    let (file, own) = read(&home.join("settings.json"))?;
    let here = keys(&file, &own)?;
    let defaults = serde_json::to_value(Settings::default()).map_err(|error| error.to_string())?;
    let effective = |set: &BTreeMap<String, Value>, key: &str| {
        set.get(key).cloned().unwrap_or_else(|| {
            key.split('.')
                .try_fold(&defaults, |value, part| value.get(part))
                .cloned()
                .unwrap_or_default()
        })
    };
    let mut names: Vec<&String> = here.keys().chain(theirs.keys()).collect();
    names.sort();
    names.dedup();
    let mut changes: Vec<Change> = names
        .into_iter()
        // Approvals name folders on the other computer, and what those would start.
        .filter(|key| *key != "projectServers")
        .map(|key| Change {
            key: key.clone(),
            value: theirs.get(key).cloned(),
            guarded: !ordinary(key),
            here: effective(&here, key),
            theirs: effective(&theirs, key),
        })
        .filter(|change| change.here != change.theirs)
        .collect();
    // The list of locked keys comes last, or it would refuse the others.
    changes.sort_by_key(|change| change.key.starts_with("settings."));
    Ok(Some(Difference {
        changes,
        has_own: !here.is_empty(),
        approved_projects: settings.project_servers.len() as u32,
    }))
}

/// What a server starts or reaches. Values of variables and headers may be secrets, so only
/// their names show.
fn server(value: &Value) -> String {
    let text = |key: &str| value[key].as_str().unwrap_or_default();
    let names = |key: &str| {
        let names: Vec<_> = value[key]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(name, _)| name.as_str())
            .collect();
        if names.is_empty() {
            String::new()
        } else {
            format!(" with {}", names.join(", "))
        }
    };
    let list = |key: &str, between: &str| {
        let parts: Vec<_> = value[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        parts.join(between)
    };
    let target = [
        text("command").to_owned(),
        list("args", " "),
        text("url").to_owned(),
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" ");
    let to = match list("to", ", ") {
        to if to.is_empty() => "nobody".to_owned(),
        to => to,
    };
    format!(
        "{}: {target}{}{}, for {to}",
        text("name"),
        names("env"),
        names("headers")
    )
}

/// Long lists show only what the other side does not have.
fn describe(key: &str, value: &Value, other: &Value) -> String {
    match value {
        Value::Array(items) => {
            let empty = Vec::new();
            let other = other.as_array().unwrap_or(&empty);
            let own: Vec<String> = items
                .iter()
                .filter(|item| !other.contains(item))
                .map(|item| match item {
                    _ if key == "mcpServers" => server(item),
                    Value::String(text) => text.clone(),
                    item => item.to_string(),
                })
                .collect();
            match own.len() {
                0 if items.is_empty() => "none".into(),
                0 => "nothing more".into(),
                _ => own.join("\n"),
            }
        }
        Value::Object(fields) => {
            let set: Vec<String> = fields
                .iter()
                .filter(|(_, value)| !value.is_null())
                .map(|(name, value)| {
                    format!(
                        "{name}: {}",
                        value
                            .as_str()
                            .map_or_else(|| value.to_string(), str::to_owned)
                    )
                })
                .collect();
            if set.is_empty() {
                "not set".into()
            } else {
                set.join("\n")
            }
        }
        Value::String(text) if !text.is_empty() => text.clone(),
        Value::Null | Value::String(_) => "not set".into(),
        value => value.to_string(),
    }
}

impl Difference {
    pub(super) fn guarded(&self) -> Vec<GuardedSetting> {
        self.changes
            .iter()
            .filter(|change| change.guarded)
            .map(|change| GuardedSetting {
                key: change.key.clone(),
                here: describe(&change.key, &change.here, &change.theirs),
                backup: describe(&change.key, &change.theirs, &change.here),
            })
            .collect()
    }

    pub(super) fn ordinary(&self) -> bool {
        self.changes.iter().any(|change| !change.guarded)
    }
}

/// The theme file is written into the page as CSS, so its values must be plain ones.
pub(super) fn theme(bytes: &[u8]) -> bool {
    fn plain(value: &Value) -> bool {
        match value {
            Value::String(text) => {
                !text.contains([';', '{', '}', '<', '>', '@', '\\', '"', '\''])
                    && !text.to_ascii_lowercase().contains("url")
                    && !text.to_ascii_lowercase().contains("image")
            }
            Value::Object(fields) => fields.iter().all(|(name, value)| {
                name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') && plain(value)
            }),
            Value::Number(_) => true,
            _ => false,
        }
    }
    serde_json::from_slice::<Value>(bytes).is_ok_and(|value| value.is_object() && plain(&value))
}
