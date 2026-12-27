//! Taking a parallel thread's copy away. The whole folder gets a new name first, in one step.
//! An interrupted delete then leaves a folder that says it was approved, never half a copy.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use harness_contracts::CopyChanges;

use super::{git, thread_root};

const REMOVING: &str = "removing";
/// Folders a build or an install writes again.
const BUILD_FOLDERS: [&str; 2] = ["target", "node_modules"];

/// Whether the folder was approved for removal and only its delete is left.
pub fn is_retired(folder: &Path) -> bool {
    thread_root(folder) == Some(folder)
        && folder.extension().is_some_and(|ending| ending == REMOVING)
}

/// Git's own folder for this copy. Without it Git would answer for a repository further up.
fn admin(root: &Path) -> Option<PathBuf> {
    let link = std::fs::read_to_string(root.join(".git")).ok()?;
    let folder = root.join(link.strip_prefix("gitdir:")?.trim());
    folder.is_dir().then_some(folder)
}

/// Matching reports an ignored directory as a whole only when the directory itself
/// is ignored. A lone ignored file under an ordinary directory still needs saving.
fn status(root: &Path) -> Result<String, String> {
    let output = super::git_bytes(
        root,
        &[
            "-c",
            "core.quotePath=false",
            "status",
            "--porcelain",
            "--untracked-files=all",
            "--ignored=matching",
        ],
    )?;
    String::from_utf8(output).map_err(|error| error.to_string())
}

fn ignored_build(line: &str) -> Option<&str> {
    let folder = line.strip_prefix("!! ")?.strip_suffix('/')?;
    BUILD_FOLDERS
        .contains(&folder.rsplit('/').next()?)
        .then_some(folder)
}

/// What only this copy has. An error means Git cannot tell.
pub fn copy_changes(root: &Path) -> Result<CopyChanges, String> {
    let admin = admin(root).ok_or("Git no longer knows this folder.")?;
    let files = status(root)?
        .lines()
        .filter(|line| ignored_build(line).is_none())
        .map(str::to_owned)
        .collect();
    let commits = git(
        root,
        &[
            "log",
            "--format=%h %s",
            "HEAD",
            "--not",
            "--branches",
            "--tags",
            "--remotes",
        ],
    )?
    .lines()
    .map(str::to_owned)
    .collect();
    let mut notes = Vec::new();
    if admin.join("locked").exists() {
        notes.push("The copy is locked in Git.".to_owned());
    }
    if admin.join("modules").exists() {
        notes.push("The copy has its own submodule repositories.".to_owned());
    }
    Ok(CopyChanges {
        files,
        commits,
        notes,
    })
}

pub fn nothing_to_lose(changes: &CopyChanges) -> bool {
    changes.files.is_empty() && changes.commits.is_empty() && changes.notes.is_empty()
}

/// Gives the copy its removal name and ends its registration in Git. The caller has checked
/// the copy, or the user confirmed the loss.
pub fn retire(root: &Path) -> Result<PathBuf, String> {
    // Git does not match a folder that is gone when its path ends in a separator.
    let root = &root.components().collect::<PathBuf>();
    if thread_root(root) != Some(root.as_path()) || is_retired(root) {
        return Err(format!("{} is not a parallel copy.", root.display()));
    }
    let admin = admin(root);
    if admin
        .as_ref()
        .is_some_and(|dir| dir.join("locked").exists())
    {
        return Err("This copy is locked in Git. Unlock it with git worktree unlock first.".into());
    }
    let common = admin
        .map(|_| {
            git(
                root,
                &["rev-parse", "--path-format=absolute", "--git-common-dir"],
            )
        })
        .transpose()?;
    let retired = free_name(root);
    std::fs::rename(root, &retired).map_err(|error| {
        format!(
            "Could not remove {}. A program may still use it: {error}",
            root.display()
        )
    })?;
    if let Some(common) = common {
        let path = root.to_string_lossy();
        let ended = git(
            Path::new(common.trim_end()),
            &["worktree", "remove", "--force", &path],
        );
        if let Err(error) = ended {
            std::fs::rename(&retired, root).map_err(|back| {
                format!("{error}. The copy is now {}: {back}", retired.display())
            })?;
            return Err(error);
        }
    }
    let _ = std::fs::remove_file(root.with_extension("providers.json"));
    Ok(retired)
}

fn free_name(root: &Path) -> PathBuf {
    (0u32..)
        .map(|number| root.with_extension(format!("{number}.{REMOVING}")))
        .find(|path| !path.exists())
        .expect("a free name")
}

/// Build output in the copy that Git ignores.
pub fn build_folders(root: &Path) -> Result<Vec<PathBuf>, String> {
    admin(root).ok_or("Git no longer knows this folder.")?;
    Ok(status(root)?
        .lines()
        .filter_map(ignored_build)
        .map(|name| root.join(name))
        .collect())
}

/// Takes the build output out of a copy that stays.
pub fn retire_builds(root: &Path) -> Result<(), String> {
    for folder in build_folders(root)? {
        std::fs::rename(&folder, free_name(root)).map_err(|error| {
            format!(
                "Could not remove {}. A program may still use it: {error}",
                folder.display()
            )
        })?;
    }
    Ok(())
}

/// Deletes one approved folder. Long paths and read-only files are no obstacle here, unlike
/// for Git on Windows. Links are removed, not followed.
pub fn delete_retired(folder: &Path) -> Result<(), String> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _turn = ONE_AT_A_TIME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if !is_retired(folder) {
        return Err(format!(
            "{} was not approved for removal.",
            folder.display()
        ));
    }
    match std::fs::remove_dir_all(folder) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("Could not remove {}: {error}", folder.display()))
        }
        _ => Ok(()),
    }
}

/// Removes a parallel thread's copy once nothing in it can be lost: no uncommitted or
/// untracked files, and its commit is reachable from a branch or tag. Returns whether the
/// copy is gone. Anything else stays for the user to bring back by hand.
pub fn release_thread_copy(directory: &Path) -> Result<bool, String> {
    let Some(root) = thread_root(directory) else {
        return Ok(false);
    };
    if !root.exists() {
        let _ = std::fs::remove_file(root.with_extension("providers.json"));
        return Ok(true);
    }
    if !nothing_to_lose(&copy_changes(root)?) {
        return Ok(false);
    }
    delete_retired(&retire(root)?)?;
    Ok(true)
}
