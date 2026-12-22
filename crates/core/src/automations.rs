//! Threads that start on a schedule and pull requests that wake a thread. This module decides
//! what is due; the desktop app owns the timers, GitHub and the threads.

pub mod request;
mod schedule;
mod watch;

use std::path::{Path, PathBuf};

use harness_contracts::Automations;

pub use schedule::{
    due, due_now, enable, local_now, missed, new_schedule, next_at, skip_until, update,
};
pub use watch::{Check, Next, Outcome, PullState, Remark, next, turns};

pub fn path(home: &Path) -> PathBuf {
    home.join("automations.json")
}

/// A missing file means none. A broken one is an error, so it is never overwritten.
pub fn load(home: &Path) -> Result<Automations, String> {
    let path = path(home);
    match std::fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("{} cannot be read: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Automations::default()),
        Err(error) => Err(format!("{} cannot be read: {error}", path.display())),
    }
}

pub fn save(home: &Path, automations: &Automations) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(automations).map_err(|error| error.to_string())?;
    std::fs::create_dir_all(home).map_err(|error| error.to_string())?;
    crate::atomic::replace(&path(home), &bytes, true).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_broken_file_is_reported_and_a_missing_one_is_empty() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(load(home.path()).unwrap(), Automations::default());
        save(home.path(), &Automations::default()).unwrap();
        assert_eq!(load(home.path()).unwrap(), Automations::default());
        std::fs::write(path(home.path()), "{").unwrap();
        assert!(load(home.path()).unwrap_err().contains("automations.json"));
    }
}
