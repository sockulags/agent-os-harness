//! A clean tree has a reproducible input without copying a single file.
//! Staged, unstaged and untracked inputs still take the eager snapshot path.
use super::*;

pub(crate) struct PendingBuilder {
    commit: String,
}

impl PendingBuilder {
    pub(crate) fn capture(project: &Path) -> Option<Self> {
        let output = command::checkout_bytes(
            project,
            &[
                "--no-optional-locks",
                "status",
                "--porcelain=v2",
                "--branch",
                "--no-ahead-behind",
                "--untracked-files=normal",
                "--ignore-submodules=none",
                "-z",
            ],
        )
        .ok()?;
        let mut records = output.strip_suffix(&[0])?.split(|b| *b == 0);
        let oid = records.next()?.strip_prefix(b"# branch.oid ")?;
        if !matches!(oid.len(), 40 | 64)
            || !oid.iter().all(u8::is_ascii_hexdigit)
            || !records.next()?.starts_with(b"# branch.head ")
            || !records.all(|record| record.starts_with(b"# "))
        {
            return None;
        }
        Some(Self {
            commit: std::str::from_utf8(oid).ok()?.into(),
        })
    }

    /// Never fall forward to HEAD or import edits made while waiting.
    pub(crate) fn checkout(self, project: &Path, path: &Path) -> Result<Worktree, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
        }
        command::checkout_git(
            project,
            &[
                "worktree",
                "add",
                "--detach",
                "--quiet",
                &path.to_string_lossy(),
                &self.commit,
            ],
        )?;
        let head =
            command::checkout_git(path, &["rev-parse", "HEAD", "--symbolic-full-name", "HEAD"])?;
        if !head.lines().eq([self.commit.as_str(), "HEAD"]) {
            return Err("Builder checkout no longer matches the queued commit.".into());
        }
        Ok(Worktree {
            path: path.to_path_buf(),
            base: snapshot(path, "the project as the builder got it")?,
        })
    }
}
