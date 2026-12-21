//! Admission already owns this exact path. A normal .git directory identifies
//! the boundary without launching rev-parse. Git still chooses HEAD, creates
//! the entire detached worktree and runs any hooks. Never apply this shortcut
//! to the general overlap check, linked checkouts or repository overrides.
use super::*;
use std::fs;

pub(super) fn ceiling(folder: &Path) -> Option<std::ffi::OsString> {
    let parent = folder.parent()?;
    #[cfg(windows)]
    let parent = {
        // canonicalize returns a verbatim path. Git for Windows compares
        // normal drive paths and separates entries with semicolons.
        let s = parent.to_str()?.strip_prefix(r"\\?\")?;
        if !matches!(s.as_bytes(), [b'A'..=b'Z' | b'a'..=b'z', b':', b'\\', ..]) || s.contains(';')
        {
            return None;
        }
        Path::new(s)
    };
    std::env::join_paths([parent]).ok()
}

pub(super) fn known_root(project: &Path, occupied: &[&Path]) -> bool {
    if !project.is_absolute()
        || project
            .components()
            .any(|part| part == std::path::Component::ParentDir)
        || occupied.first() != Some(&project)
        || std::env::vars_os().any(|(k, _)| {
            let name = k.to_string_lossy().to_ascii_uppercase();
            name.starts_with("GIT_CONFIG_")
                || matches!(
                    name.as_str(),
                    "GIT_DIR"
                        | "GIT_COMMON_DIR"
                        | "GIT_WORK_TREE"
                        | "GIT_INDEX_FILE"
                        | "GIT_OBJECT_DIRECTORY"
                        | "GIT_CEILING_DIRECTORIES"
                        | "HARNESS_GIT_LAUNCHER"
                )
        })
    {
        return false;
    }
    conventional(&project.join(".git")).unwrap_or(false)
}

fn conventional(dir: &Path) -> std::io::Result<bool> {
    if !fs::symlink_metadata(dir)?.is_dir()
        || !dir.join("objects").is_dir()
        || !dir.join("refs").is_dir()
        || !dir.join("HEAD").is_file()
        || dir.join("commondir").try_exists()?
        || dir.join("config.worktree").try_exists()?
    {
        return Ok(false);
    }
    let config = dir.join("config");
    let meta = fs::symlink_metadata(&config)?;
    if !meta.is_file() || meta.len() > 64 * 1024 {
        return Ok(false);
    }
    let text = fs::read_to_string(config)?.to_ascii_lowercase();
    // Only ordinary non-bare repositories. Defer includes, overrides and
    // unfamiliar formatting to Git rather than parsing its config language.
    Ok(!text.contains("worktree")
        && !text.contains("include")
        && !text.contains("\\\n")
        && text
            .lines()
            .filter(|line| line.trim_start().starts_with("bare"))
            .map(str::trim)
            .eq(["bare = false"]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_checkout_never_uses_a_parent_after_the_source_disappears() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("nested");
        fs::create_dir(&source).unwrap();
        git(tmp.path(), &["init", "-q"]).unwrap();
        let boundary = ceiling(&source.canonicalize().unwrap()).unwrap();
        assert!(git(&source, &["rev-parse", "--show-toplevel"]).is_ok());
        assert!(
            super::super::command::add_worktree(
                &source,
                Some(boundary),
                &["rev-parse", "--show-toplevel"]
            )
            .is_err()
        );
    }

    #[test]
    fn only_accept_ordinary_layouts() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join(".git");
        fs::create_dir_all(dir.join("refs")).unwrap();
        fs::create_dir(dir.join("objects")).unwrap();
        fs::write(dir.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        for (extra, accepted) in [
            ("", true),
            ("\nWorkTree = ..", false),
            ("\n[IncludeIf \"gitdir:here\"]", false),
            ("\nbare=true", false),
        ] {
            fs::write(
                dir.join("config"),
                format!("[core]\n\tbare = false{extra}\n"),
            )
            .unwrap();
            assert_eq!(conventional(&dir).unwrap(), accepted);
        }
    }
}
