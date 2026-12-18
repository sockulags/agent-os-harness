use super::*;

impl SettingsFiles {
    /// Spec 53: the effective global settings key by key, and the log newest first.
    pub fn page(&self) -> Result<SettingsPage, String> {
        let file = read_file(&self.global())?;
        let settings = crate::settings::load_from(&self.global())?;
        let effective = serde_json::to_value(&settings)
            .map_err(|error| format!("could not encode the settings: {error}"))?;
        let mut keys = Vec::new();
        leaves(&effective, "", &mut keys);
        keys.retain(|key| {
            !overlaps(key, "roles.reserveModels") && !overlaps(key, "gate.permissions")
        });
        keys.push("roles.reserveModels".into());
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
            command_permissions: crate::run_gate::command_access(&settings.gate, &locked),
            global_file: self.global().display().to_string(),
            log_file: self.log_file().display().to_string(),
            values,
            log,
        })
    }
}
