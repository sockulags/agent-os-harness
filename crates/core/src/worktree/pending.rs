//! A clean tree has a reproducible input without copying a single file.
//! Capture bounded tracked edits and regular untracked files before queueing.
use super::*;

pub(crate) struct PendingBuilder {
    commit: String,
    edits: Option<edits::Edits>,
}

impl PendingBuilder {
    pub(crate) fn capture(project: &Path) -> Option<Self> {
        let output = command::limited(
            project,
            &[
                "--no-optional-locks",
                "status",
                "--porcelain=v2",
                "--branch",
                "--no-ahead-behind",
                "--untracked-files=all",
                "--ignore-submodules=none",
                "-z",
            ],
            128 * 1024,
        )?;
        let mut records = output.strip_suffix(&[0])?.split(|b| *b == 0);
        let oid = records.next()?.strip_prefix(b"# branch.oid ")?;
        if !matches!(oid.len(), 40 | 64)
            || !oid.iter().all(u8::is_ascii_hexdigit)
            || !records.next()?.starts_with(b"# branch.head ")
        {
            return None;
        }
        let commit = std::str::from_utf8(oid).ok()?.to_owned();
        let mut tracked = false;
        let mut names = Vec::new();
        while let Some(row) = records.next() {
            if row.starts_with(b"# ") {
                continue;
            }
            if let Some(name) = row.strip_prefix(b"? ") {
                names.push(PathBuf::from(std::str::from_utf8(name).ok()?));
            } else if row.starts_with(b"1 ") || row.starts_with(b"2 ") {
                if !row.split(|&b| b == b' ').nth(2)?.starts_with(b"N...") {
                    return None;
                }
                tracked = true;
                if row.starts_with(b"2 ") {
                    records.next()?;
                }
            } else {
                return None;
            }
        }
        let edits = if tracked || !names.is_empty() {
            Some(edits::Edits::capture(project, &commit, &names, tracked)?)
        } else {
            None
        };
        Some(Self { commit, edits })
    }

    /// Never fall forward to HEAD or import edits made while waiting.
    pub(crate) fn checkout(self, project: &Path, path: &Path) -> Result<Worktree, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
        }
        super::sibling::beside_others(project, path, || {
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
            )
        })?;
        let head =
            command::checkout_git(path, &["rev-parse", "HEAD", "--symbolic-full-name", "HEAD"])?;
        if !head.lines().eq([self.commit.as_str(), "HEAD"]) {
            return Err(
                "The working copy no longer matches the commit the worker should start from."
                    .into(),
            );
        }
        if let Some(edits) = self.edits {
            edits.apply(path)?;
        }
        Ok(Worktree {
            path: path.to_path_buf(),
            base: snapshot(path, "the project as the builder got it")?,
        })
    }
}
