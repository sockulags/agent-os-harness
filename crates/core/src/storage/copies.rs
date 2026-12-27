//! The parallel threads' working copies: whose they are, and which may go.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use harness_contracts::{CopyChanges, CopyState, LeftOut, ThreadCopy, ThreadMeta};

use super::size;
use crate::ledger::ThreadStore;
use crate::worktree::{release, thread_root};

struct Found {
    root: PathBuf,
    owners: Vec<ThreadMeta>,
    state: CopyState,
}

fn threads(home: &Path) -> Result<Vec<ThreadMeta>, String> {
    ThreadStore::new(home.join("threads"))
        .list()
        .map_err(|error| error.to_string())
}

fn owned_root(meta: &ThreadMeta) -> Option<&Path> {
    meta.project
        .as_deref()
        .and_then(|project| thread_root(Path::new(project)))
}

/// Every copy in the Harness home, and beside the copies its threads name elsewhere.
fn roots(home: &Path, threads: &[ThreadMeta]) -> Vec<PathBuf> {
    let parents: BTreeSet<PathBuf> = threads
        .iter()
        .filter_map(|meta| owned_root(meta)?.parent().map(Path::to_path_buf))
        .chain([home.join("thread-worktrees")])
        .collect();
    parents
        .iter()
        .filter_map(|parent| std::fs::read_dir(parent).ok())
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path())
        .filter(|path| thread_root(path) == Some(path))
        .collect()
}

/// A draft checkout has no thread yet. Its name carries the process that made it.
fn starting_here(root: &Path) -> bool {
    root.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.split('-').nth(2))
        .is_some_and(|process| process == format!("{:x}", std::process::id()))
}

fn state(root: &Path, owners: &[ThreadMeta]) -> CopyState {
    if release::is_retired(root) {
        return CopyState::Leftover;
    }
    if owners.iter().any(|meta| !meta.archived) || (owners.is_empty() && starting_here(root)) {
        return CopyState::InUse;
    }
    match release::copy_changes(root) {
        Err(_) => CopyState::Unknown,
        Ok(changes) if !release::nothing_to_lose(&changes) => CopyState::Changed,
        Ok(_) if owners.is_empty() => CopyState::Unowned,
        Ok(_) => CopyState::Removable,
    }
}

/// Runs `work` for every item at the same time. Each waits for Git or the disk.
fn each<T: Send, R: Send>(items: Vec<T>, work: impl Fn(T) -> R + Sync) -> Vec<R> {
    let work = &work;
    std::thread::scope(|scope| {
        let running: Vec<_> = items
            .into_iter()
            .map(|item| scope.spawn(move || work(item)))
            .collect();
        running
            .into_iter()
            .map(|thread| thread.join().expect("a copy was inspected"))
            .collect()
    })
}

fn inspect(root: PathBuf, threads: &[ThreadMeta]) -> Found {
    let owners: Vec<ThreadMeta> = threads
        .iter()
        .filter(|meta| owned_root(meta) == Some(&root))
        .cloned()
        .collect();
    let state = state(&root, &owners);
    Found {
        root,
        owners,
        state,
    }
}

fn find(home: &Path) -> Result<Vec<Found>, String> {
    let threads = threads(home)?;
    Ok(each(roots(home, &threads), |root| inspect(root, &threads)))
}

fn selected_root(home: &Path, threads: &[ThreadMeta], path: &str) -> Result<PathBuf, String> {
    roots(home, threads)
        .into_iter()
        .find(|root| root == Path::new(path))
        .ok_or_else(|| "This working copy is already gone.".to_owned())
}

fn find_one(home: &Path, path: &str) -> Result<Found, String> {
    let threads = threads(home)?;
    Ok(inspect(selected_root(home, &threads, path)?, &threads))
}

/// The copies, largest first.
pub(super) fn list(home: &Path) -> Result<Vec<ThreadCopy>, String> {
    let mut copies = each(find(home)?, |copy| {
        let bytes = size(&copy.root);
        let reclaimable = match copy.state {
            CopyState::Leftover | CopyState::Removable => bytes,
            CopyState::Changed if !copy.owners.is_empty() => release::build_folders(&copy.root)
                .unwrap_or_default()
                .iter()
                .map(|folder| size(folder))
                .sum(),
            _ => 0,
        };
        let owner = copy
            .owners
            .iter()
            .find(|meta| !meta.archived)
            .or(copy.owners.first());
        ThreadCopy {
            path: copy.root.display().to_string(),
            thread: owner.map(|meta| meta.id.clone()),
            title: owner.map(|meta| meta.title.clone()),
            state: copy.state,
            bytes,
            reclaimable,
        }
    });
    copies.sort_by_key(|copy| std::cmp::Reverse(copy.bytes));
    Ok(copies)
}

/// Takes what can be made again out of the archived threads' copies. This is quick. The disk
/// space comes back with `delete_retired`. Returns what could not be taken.
pub fn retire_archived(home: &Path, with_builds: bool) -> Result<Vec<String>, String> {
    Ok(find(home)?
        .iter()
        .filter_map(|copy| match copy.state {
            CopyState::Removable => release::retire(&copy.root).err(),
            CopyState::Changed if with_builds && !copy.owners.is_empty() => {
                release::retire_builds(&copy.root).err()
            }
            _ => None,
        })
        .collect())
}

/// Takes the copy of one archived thread when nothing in it can be lost.
pub fn retire_for(home: &Path, id: &str) -> Result<(), String> {
    let threads = threads(home)?;
    let Some(root) = threads
        .iter()
        .find(|meta| meta.id == id)
        .and_then(owned_root)
    else {
        return Ok(());
    };
    let owners: Vec<ThreadMeta> = threads
        .iter()
        .filter(|meta| owned_root(meta) == Some(root))
        .cloned()
        .collect();
    if root.is_dir() && state(root, &owners) == CopyState::Removable {
        release::retire(root)?;
    }
    Ok(())
}

/// Takes one copy the user chose, also with what only it has. Never one in use.
pub fn retire_chosen(home: &Path, path: &str) -> Result<(), String> {
    let copy = find_one(home, path)?;
    match copy.state {
        CopyState::InUse => Err("A thread uses this copy. Archive the thread first.".into()),
        CopyState::Leftover => Ok(()),
        _ => release::retire(&copy.root).map(|_| ()),
    }
}

pub fn changes(home: &Path, path: &str) -> Result<CopyChanges, String> {
    release::copy_changes(&selected_root(home, &threads(home)?, path)?)
}

/// The copies that hold something of their own, also those in use, by title and path. One that
/// Git cannot read counts, since nobody can say what is in it.
pub fn unsaved(home: &Path) -> Result<Vec<LeftOut>, String> {
    let threads = threads(home)?;
    let roots = roots(home, &threads);
    let found = each(roots, |root| {
        let safe = release::is_retired(&root)
            || release::copy_changes(&root)
                .is_ok_and(|changes| changes.files.is_empty() && changes.commits.is_empty());
        (!safe).then(|| LeftOut {
            title: threads
                .iter()
                .find(|meta| owned_root(meta) == Some(&root))
                .map_or_else(
                    || {
                        root.file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into()
                    },
                    |meta| meta.title.clone(),
                ),
            path: root.display().to_string(),
        })
    });
    Ok(found.into_iter().flatten().collect())
}

/// Deletes every folder that was approved for removal, also from an earlier interrupted run.
/// One failure does not stop the others.
pub fn delete_retired(home: &Path) -> Result<Vec<String>, String> {
    Ok(roots(home, &threads(home)?)
        .iter()
        .filter(|root| release::is_retired(root))
        .filter_map(|root| release::delete_retired(root).err())
        .collect())
}

/// Removes the copies of threads archived before this start. Failures go to the log.
pub fn sweep(home: &Path) {
    for result in [retire_archived(home, false), delete_retired(home)] {
        for problem in result.unwrap_or_else(|error| vec![error]) {
            crate::log::note(format!("A working copy stays: {problem}"));
        }
    }
}

#[cfg(test)]
mod tests;
