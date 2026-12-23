use harness_contracts::Role;

use super::*;

/// The keys the page lists. A role without an entry still shows its provider and model, so
/// each can be picked on its own.
pub(super) fn keys(effective: &Value) -> Vec<String> {
    let mut all = Vec::new();
    leaves(effective, "", &mut all);
    let mut keys = Vec::new();
    for key in all {
        if overlaps(&key, "roles.reserveModels") || overlaps(&key, "gate.permissions") {
            continue;
        }
        let role = key.strip_prefix("roles.").and_then(Role::from_name);
        if role.is_some() {
            keys.extend([format!("{key}.provider"), format!("{key}.model")]);
        } else {
            keys.push(key);
        }
    }
    keys.push("roles.reserveModels".into());
    keys
}

impl SettingsFiles {
    /// Spec 53: the effective global settings key by key, and the log newest first.
    pub fn page(&self) -> Result<SettingsPage, String> {
        let file = read_file(&self.global())?;
        let settings = crate::settings::load_from(&self.global())?;
        let effective = serde_json::to_value(&settings)
            .map_err(|error| format!("could not encode the settings: {error}"))?;
        let mut locked = settings.settings.locked_keys.clone();
        locked.push(LOCK_LIST.into());
        let values = keys(&effective)
            .into_iter()
            .map(|key| {
                let parts: Vec<&str> = key.split('.').collect();
                SettingValue {
                    value: get(&effective, &parts).unwrap_or(&Value::Null).to_string(),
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
            command_permissions: crate::run_gate::command_access(&settings.gate, &locked),
            global_file: self.global().display().to_string(),
            log_file: self.log_file().display().to_string(),
            values,
            log,
        })
    }
}
