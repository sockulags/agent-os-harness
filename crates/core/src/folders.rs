//! The folder picker's listing (spec 13, rev 6): folders only, repositories marked with their
//! branch, so the user can find a project without typing its path.

use std::path::{Path, PathBuf};

use harness_contracts::{FolderEntry, FolderListing};

/// The branch `.git/HEAD` names, or none for a detached head or a folder that is no repository.
/// A worktree's `.git` is a file pointing at its real Git folder.
fn branch(folder: &Path) -> Option<String> {
    let dot_git = folder.join(".git");
    let git_dir = if dot_git.is_file() {
        let text = std::fs::read_to_string(&dot_git).ok()?;
        let target = text.trim().strip_prefix("gitdir:")?.trim();
        folder.join(target)
    } else {
        dot_git
    };
    let head = std::fs::read_to_string(git_dir.join("HEAD")).ok()?;
    head.trim()
        .strip_prefix("ref: refs/heads/")
        .map(str::to_owned)
}

pub fn entry(folder: &Path) -> FolderEntry {
    let name = folder.file_name().map_or_else(
        || folder.display().to_string(),
        |name| name.to_string_lossy().into_owned(),
    );
    FolderEntry {
        name,
        path: folder.display().to_string(),
        repo: folder.join(".git").exists(),
        branch: branch(folder),
    }
}

fn roots(home: Option<&Path>) -> Vec<FolderEntry> {
    let mut roots: Vec<FolderEntry> = home.map(entry).into_iter().collect();
    if cfg!(windows) {
        roots.extend(
            (b'A'..=b'Z')
                .map(|letter| PathBuf::from(format!("{}:\\", letter as char)))
                .filter(|drive| drive.is_dir())
                .map(|drive| FolderEntry {
                    name: drive.display().to_string(),
                    ..entry(&drive)
                }),
        );
    } else {
        roots.push(FolderEntry {
            name: "/".into(),
            ..entry(Path::new("/"))
        });
    }
    roots
}

/// Why no thread can work in `folder` now, and what the user can do. None when one can.
pub fn trouble(folder: &Path) -> Option<String> {
    use std::io::ErrorKind;
    let path = folder.display();
    let error = std::fs::read_dir(folder).err()?;
    let (what, then) = match error.kind() {
        ErrorKind::NotFound => (
            format!("{path} is not on this computer."),
            "To continue it, put the folder back or connect its drive.".to_owned(),
        ),
        ErrorKind::PermissionDenied => (
            format!("Harness may not open {path}."),
            "To continue it, give your account access to the folder.".to_owned(),
        ),
        ErrorKind::NotADirectory => (
            format!("{path} is a file, not a folder."),
            "To continue it, put the folder back.".to_owned(),
        ),
        _ => (
            format!("Harness cannot open {path} now."),
            error.to_string(),
        ),
    };
    Some(format!("{what} You can read the thread. {then}"))
}

/// The folders in `folder`, hidden ones left out, sorted by name; with none, the places to
/// start from.
pub fn list(folder: Option<&Path>, home: Option<&Path>) -> Result<FolderListing, String> {
    let Some(folder) = folder else {
        return Ok(FolderListing {
            folder: None,
            parent: None,
            folders: roots(home),
        });
    };
    let reading = std::fs::read_dir(folder)
        .map_err(|error| format!("could not open {}: {error}", folder.display()))?;
    let mut folders: Vec<FolderEntry> = reading
        .filter_map(Result::ok)
        .filter(|item| item.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|item| !item.file_name().to_string_lossy().starts_with('.'))
        .map(|item| entry(&item.path()))
        .collect();
    folders.sort_by_key(|entry| entry.name.to_lowercase());
    Ok(FolderListing {
        folder: Some(entry(folder)),
        parent: folder.parent().map(|parent| parent.display().to_string()),
        folders,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_cannot_be_used_says_why() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(trouble(home.path()), None);
        let gone = trouble(&home.path().join("gone")).unwrap();
        assert!(gone.contains("is not on this computer"), "{gone}");
        let file = home.path().join("file");
        std::fs::write(&file, "").unwrap();
        let file = trouble(&file).unwrap();
        assert!(!file.contains("is not on this computer"), "{file}");
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_harness_may_not_open_is_not_called_missing() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        let locked = home.path().join("locked");
        std::fs::create_dir(&locked).unwrap();
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        // Root may open everything.
        if std::fs::read_dir(&locked).is_err() {
            let text = trouble(&locked).unwrap();
            assert!(text.starts_with("Harness may not open"), "{text}");
        }
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    fn lists_folders_marks_repositories_and_their_branch() {
        let root = tempfile::tempdir().unwrap();
        let repo = root.path().join("my-store");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(repo.join(".git").join("HEAD"), "ref: refs/heads/main\n").unwrap();
        let detached = root.path().join("Archive");
        std::fs::create_dir_all(detached.join(".git")).unwrap();
        std::fs::write(detached.join(".git").join("HEAD"), "4f2a9c\n").unwrap();
        std::fs::create_dir(root.path().join("notes")).unwrap();
        std::fs::create_dir(root.path().join(".cache")).unwrap();
        std::fs::write(root.path().join("readme.txt"), "a file").unwrap();

        let listing = list(Some(root.path()), None).unwrap();
        let names: Vec<&str> = listing.folders.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["Archive", "my-store", "notes"]);
        assert!(listing.folders[1].repo);
        assert_eq!(listing.folders[1].branch.as_deref(), Some("main"));
        assert!(listing.folders[0].repo);
        assert_eq!(listing.folders[0].branch, None);
        assert!(!listing.folders[2].repo);
        assert_eq!(
            listing.parent.as_deref(),
            root.path()
                .parent()
                .map(|p| p.display().to_string())
                .as_deref()
        );
    }

    #[test]
    fn a_worktree_points_at_its_git_folder() {
        let root = tempfile::tempdir().unwrap();
        let real = root.path().join("real-git");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("HEAD"), "ref: refs/heads/agent/U30\n").unwrap();
        let tree = root.path().join("tree");
        std::fs::create_dir(&tree).unwrap();
        std::fs::write(tree.join(".git"), format!("gitdir: {}\n", real.display())).unwrap();
        assert_eq!(entry(&tree).branch.as_deref(), Some("agent/U30"));
    }

    #[test]
    fn without_a_folder_it_offers_home_first_and_a_missing_folder_is_an_error() {
        let home = tempfile::tempdir().unwrap();
        let listing = list(None, Some(home.path())).unwrap();
        assert_eq!(listing.folders[0].path, home.path().display().to_string());
        assert!(listing.folders.len() >= 2);
        let error = list(Some(&home.path().join("gone")), None).unwrap_err();
        assert!(error.contains("could not open"));
    }
}
