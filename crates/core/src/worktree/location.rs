//! Only the process launching Harness chooses where to store thread data.
//! Project settings must not redirect another checkout or its policy sidecar.
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
};

pub(super) fn parent(home: &Path, source: &Path) -> Result<PathBuf, String> {
    choose(home, source, std::env::var_os("HARNESS_THREAD_HOME"))
}

fn choose(home: &Path, source: &Path, value: Option<OsString>) -> Result<PathBuf, String> {
    let location = value.filter(|v| !v.is_empty()).map(PathBuf::from);
    if let Some(path) = &location {
        if !path.is_absolute() || !path.is_dir() || path.to_str().is_none() {
            return Err("HARNESS_THREAD_HOME must be an existing absolute directory.".into());
        }
        let resolved = path
            .canonicalize()
            .map_err(|e| format!("Cannot resolve HARNESS_THREAD_HOME: {e}"))?;
        if resolved.starts_with(source)
            || resolved
                .components()
                .any(|p| p.as_os_str().eq_ignore_ascii_case(".git"))
        {
            return Err(
                "Choose a private HARNESS_THREAD_HOME outside the active project and Git metadata."
                    .into(),
            );
        }
    }
    let parent = location.as_deref().unwrap_or(home).join("thread-worktrees");
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    if location.is_some() {
        let meta = parent.symlink_metadata().map_err(|e| e.to_string())?;
        let redirected = meta.is_symlink();
        #[cfg(windows)]
        let redirected = {
            use std::os::windows::fs::MetadataExt;
            redirected || meta.file_attributes() & 0x400 != 0
        };
        if redirected {
            return Err("Use a regular thread-worktrees directory in HARNESS_THREAD_HOME.".into());
        }
    }
    if parent
        .canonicalize()
        .map_err(|e| e.to_string())?
        .starts_with(source)
    {
        return Err("Cannot place a worktree inside the active project.".into());
    }
    Ok(parent)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_bad_choices_before_writing_into_the_source() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("project");
        fs::create_dir_all(source.join("data")).unwrap();
        let actual = source.canonicalize().unwrap();
        for path in [
            PathBuf::from("relative"),
            tmp.path().join("missing"),
            source.clone(),
            source.join("data"),
        ] {
            assert!(choose(tmp.path(), &actual, Some(path.clone().into_os_string())).is_err());
            assert!(!path.join("thread-worktrees").exists());
        }
        assert_eq!(
            choose(tmp.path(), &actual, Some(OsString::new())).unwrap(),
            tmp.path().join("thread-worktrees")
        );
    }

    #[cfg(unix)]
    #[test]
    fn reject_a_redirected_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("data");
        fs::create_dir(&path).unwrap();
        std::os::unix::fs::symlink(tmp.path(), path.join("thread-worktrees")).unwrap();
        assert!(
            choose(
                tmp.path(),
                &tmp.path().join("project"),
                Some(path.into_os_string())
            )
            .is_err()
        );
    }
}
