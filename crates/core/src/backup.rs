//! A backup of the user's own Harness data in one zip file, and bringing one in.
//!
//! A backup holds only the files `names` allows. An import is checked and adapted in a folder
//! of its own first. Then whole files move into place, so stopping halfway loses nothing.

use std::collections::BTreeMap;
use std::fs::File;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

mod apply;
mod compare;
mod conversations;
mod export;
mod names;
mod projects;
mod schedules;
mod stage;
#[cfg(test)]
mod tests;

pub use apply::apply;
pub use export::{check, export};
pub(crate) use names::portable;
pub use stage::{Staged, open};
#[cfg(test)]
use {apply::apply_steps, stage::open_within};

/// Raise it when an older Harness could misread a new backup.
const FORMAT: u32 = 2;
const MANIFEST: &str = "manifest.json";
/// Staging folders in the home begin with this.
const STAGING: &str = "importing-";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: u32,
    harness_version: String,
    created_at: String,
    /// The Harness home the backup came from. Attachments are named by their full path.
    home: String,
    files: u64,
    bytes: u64,
    /// The project each conversation's working copy was made from.
    #[serde(default)]
    origins: BTreeMap<String, String>,
    /// Folders in `skills` that were switched off. Their ids follow the home's path.
    #[serde(default)]
    skills_off: Vec<String>,
}

/// What an archive may unpack to. The export keeps to the same limits.
struct Limits {
    files: u64,
    bytes: u64,
    /// Unpacked bytes for each packed one, beyond the first `free` bytes.
    ratio: u64,
    free: u64,
    /// One file that is read whole.
    document: u64,
}

const LIMITS: Limits = Limits {
    files: 200_000,
    bytes: 64 << 30,
    ratio: 200,
    free: 256 << 20,
    document: 64 << 20,
};

impl Limits {
    fn check(&self, files: u64, bytes: u64, packed: u64) -> Result<(), String> {
        if files > self.files {
            return Err(format!("It holds more than {} files.", self.files));
        }
        let packed_limit = packed.saturating_mul(self.ratio).saturating_add(self.free);
        if bytes > self.bytes.min(packed_limit) {
            return Err("It unpacks to more data than Harness accepts.".into());
        }
        Ok(())
    }
}

/// Held while a backup is read in, also against another Harness on the same home.
struct Lock(File);

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

fn lock(home: &Path) -> Result<Lock, String> {
    let folder = home.join("session-locks");
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let file = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(folder.join("backup"))
        .map_err(|error| error.to_string())?;
    file.try_lock()
        .map_err(|_| "Another import is open. Finish or cancel it first.".to_owned())?;
    Ok(Lock(file))
}

/// Removes what an import left behind when Harness closed in the middle of it.
pub fn clean(home: &Path) {
    // Nothing to do is the usual case, and must not create a home.
    let left = leftovers(home);
    if left.is_empty() {
        return;
    }
    let Ok(_lock) = lock(home) else { return };
    for folder in left {
        if let Err(error) = std::fs::remove_dir_all(&folder) {
            crate::log::note(format!("Could not remove {}: {error}", folder.display()));
        }
    }
}

fn leftovers(home: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(home)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with(STAGING))
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path())
        .collect()
}

/// The names in a folder, in order. A missing folder has none.
pub(crate) fn children(folder: &Path) -> Vec<(String, PathBuf)> {
    children_reporting(folder, &mut Vec::new())
}

fn children_reporting(folder: &Path, skipped: &mut Vec<String>) -> Vec<(String, PathBuf)> {
    let entries = match std::fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) => {
            if error.kind() != std::io::ErrorKind::NotFound {
                skipped.push(format!("{} cannot be read: {error}", folder.display()));
            }
            return Vec::new();
        }
    };
    let mut all = Vec::new();
    for entry in entries {
        match entry {
            Ok(entry) => match entry.file_name().into_string() {
                Ok(name) => all.push((name, entry.path())),
                Err(_) => skipped.push(format!("{} has an invalid name.", entry.path().display())),
            },
            Err(error) => skipped.push(format!("{} cannot be read: {error}", folder.display())),
        }
    }
    all.sort();
    all
}
