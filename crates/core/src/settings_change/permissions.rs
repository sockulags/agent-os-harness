use super::*;

/// A source switch changes the whole agentOs section. A lock on agentOs.path
/// must still apply, and a later ref change must prevent undoing the section.
pub(super) fn overlaps(a: &str, b: &str) -> bool {
    a == b || a.starts_with(&format!("{b}.")) || b.starts_with(&format!("{a}."))
}

impl SettingsFiles {
    pub(super) fn check_unlocked(&self, key: &str) -> Result<(), String> {
        let settings = crate::settings::load_from(&self.global())?;
        let mut locked = settings.settings.locked_keys;
        locked.push(LOCK_LIST.into());
        match locked.iter().find(|lock| overlaps(key, lock)) {
            Some(lock) => Err(format!(
                "`{key}` is locked (setting settings.lockedKeys has `{lock}`); only the user can change it"
            )),
            None => Ok(()),
        }
    }

    /// Spec 49, rev 6: keys only the user changes, so an agent cannot loosen its own gate.
    pub(super) fn check_open_to_agent(&self, key: &str) -> Result<(), String> {
        let settings = crate::settings::load_from(&self.global())?;
        let mut locked = settings.settings.agent_locked_keys;
        locked.push(AGENT_LOCK_LIST.into());
        locked.extend([
            "gate.permissions".into(),
            "roles.allowedProviders".into(),
            "roles.reserveModels".into(),
            // Each of these could hand the agent more than the user gave it.
            "gate".into(),
            "mcpServers".into(),
            "projectServers".into(),
            // What Squad is used for is the user's to choose.
            "addons".into(),
            "settings".into(),
            "threads.defaultTrust".into(),
            "updates".into(),
        ]);
        match locked.iter().find(|lock| overlaps(key, lock)) {
            Some(lock) => Err(format!(
                "`{key}` can only be changed by the user (settings.agentLockedKeys includes `{lock}`). Explain the proposed change with ask_user."
            )),
            None => Ok(()),
        }
    }
}
