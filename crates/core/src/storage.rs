//! What Harness keeps on disk and how the user removes it. Nothing here runs on its own.

use std::path::{Path, PathBuf};

use harness_contracts::{
    ArchivedThread, CopyState, ProviderDefinition, StorageArea, StorageUse, ThreadMeta,
};

use crate::ledger::ThreadStore;

pub mod copies;

/// The parallel threads' copies are listed one by one instead.
const AREAS: [&str; 7] = [
    "threads",
    "media",
    "worktrees",
    "adapters",
    "scratch",
    "checks",
    "logs",
];

/// Bytes below a folder. Links are not followed, so nothing outside is counted.
fn size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    entries
        .filter_map(Result::ok)
        .map(|entry| match entry.metadata() {
            Ok(data) if data.is_dir() => size(&entry.path()),
            Ok(data) if data.is_file() => data.len(),
            _ => 0,
        })
        .sum()
}

/// The folders that belong to one thread alone.
fn folders(home: &Path, id: &str) -> [PathBuf; 5] {
    ["threads", "media", "scratch", "checks", "worktrees"].map(|area| home.join(area).join(id))
}

pub fn usage(home: &Path, used: &[ProviderDefinition]) -> Result<StorageUse, String> {
    let mut archived: Vec<ThreadMeta> = ThreadStore::new(home.join("threads"))
        .list()
        .map_err(|error| error.to_string())?;
    archived.retain(|meta| meta.archived);
    let copies = copies::list(home)?;
    let mut archived: Vec<ArchivedThread> = archived
        .into_iter()
        .map(|meta| {
            let project = meta.project.as_deref().map(Path::new);
            let copy: u64 = copies
                .iter()
                .filter(|copy| copy.state != CopyState::InUse)
                .filter(|copy| project.is_some_and(|path| path.starts_with(&copy.path)))
                .map(|copy| copy.bytes)
                .sum();
            let own: u64 = folders(home, &meta.id).iter().map(|path| size(path)).sum();
            ArchivedThread {
                bytes: own + copy,
                folder_missing: project.is_some_and(|path| {
                    // A folder Harness may not open is still there.
                    std::fs::metadata(path)
                        .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
                }),
                id: meta.id,
                title: meta.title,
                project: meta.project,
                created_at: meta.created_at,
            }
        })
        .collect();
    archived.sort_by_key(|thread| std::cmp::Reverse(thread.bytes));
    Ok(StorageUse {
        folder: home.display().to_string(),
        areas: AREAS
            .iter()
            .map(|name| StorageArea {
                name: (*name).to_owned(),
                bytes: size(&home.join(name)),
            })
            .filter(|area| area.bytes > 0)
            .collect(),
        copies,
        archived,
        unused_adapters: unused_adapters(home, used)
            .iter()
            .map(|path| size(path))
            .sum(),
    })
}
/// Deletes an archived thread for good, with its workers' copies and, without a project, its own
/// folder. Project files, attachments and a parallel copy that has changes stay.
pub fn delete_thread(home: &Path, id: &str) -> Result<(), String> {
    let meta = ThreadStore::new(home.join("threads"))
        .meta(id)
        .map_err(|error| error.to_string())?;
    if !meta.archived {
        return Err("Archive the thread before deleting it.".into());
    }
    // The history goes last, so an interrupted delete still lists the thread.
    for folder in folders(home, id).iter().rev() {
        remove(folder)?;
    }
    Ok(())
}

fn remove(folder: &Path) -> Result<(), String> {
    match std::fs::remove_dir_all(folder) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("could not remove {}: {error}", folder.display()))
        }
        _ => Ok(()),
    }
}

pub fn unused_adapters(home: &Path, used: &[ProviderDefinition]) -> Vec<PathBuf> {
    let keep: Vec<PathBuf> = used
        .iter()
        .filter_map(crate::adapters::npm_package)
        .map(|(package, version)| crate::adapters::folder(home, &package, &version))
        .collect();
    let Ok(entries) = std::fs::read_dir(home.join("adapters")) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        // An install in progress has its own ending and is not ours to take.
        .filter(|path| {
            path.is_dir()
                && !keep.contains(path)
                && path.extension().is_none_or(|ending| ending != "installing")
        })
        .collect()
}

pub fn remove_unused_adapters(home: &Path, used: &[ProviderDefinition]) -> Result<(), String> {
    unused_adapters(home, used)
        .iter()
        .try_for_each(|path| remove(path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_archived_threads_go_and_only_with_their_own_folders() {
        let home = tempfile::tempdir().unwrap();
        let store = ThreadStore::new(home.path().join("threads"));
        let [gone, kept] = ["gone", "kept"].map(|title| {
            let id = store.create(title, "fake", None).unwrap().meta().id.clone();
            let media = home.path().join("media").join(&id);
            std::fs::create_dir_all(&media).unwrap();
            std::fs::write(media.join("a.png"), [0; 10]).unwrap();
            id
        });
        assert!(delete_thread(home.path(), &gone).is_err());
        assert!(delete_thread(home.path(), "..").is_err());
        store
            .update_meta(&gone, |meta| meta.archived = true)
            .unwrap();
        let seen = usage(home.path(), &[]).unwrap();
        assert_eq!(seen.archived.len(), 1);
        assert!(seen.archived[0].bytes > 10 && !seen.archived[0].folder_missing);
        let media = seen.areas.iter().find(|area| area.name == "media").unwrap();
        assert_eq!(media.bytes, 20);

        delete_thread(home.path(), &gone).unwrap();
        assert!(store.meta(&gone).is_err());
        assert!(!home.path().join("media").join(&gone).exists());
        assert!(home.path().join("media").join(&kept).exists());
        assert!(usage(home.path(), &[]).unwrap().archived.is_empty());
    }

    #[test]
    fn adapters_in_use_or_being_installed_stay() {
        let home = tempfile::tempdir().unwrap();
        let used = ProviderDefinition {
            id: "a".into(),
            command: "npx".into(),
            args: vec!["-y".into(), "@x/acp@2.0.0".into()],
            env: Default::default(),
            login_hint: None,
        };
        for name in ["x-acp-1.0.0", "x-acp-2.0.0", "x-acp-3.0.installing"] {
            let folder = home.path().join("adapters").join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("f"), [0; 7]).unwrap();
        }
        let used = [used];
        assert_eq!(usage(home.path(), &used).unwrap().unused_adapters, 7);
        remove_unused_adapters(home.path(), &used).unwrap();
        assert!(!home.path().join("adapters/x-acp-1.0.0").exists());
        assert!(home.path().join("adapters/x-acp-2.0.0").exists());
        assert!(home.path().join("adapters/x-acp-3.0.installing").exists());
    }
}
