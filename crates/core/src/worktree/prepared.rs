use super::*;

/// One unpublished copy. Only a fresh validation can transfer it to a thread.
pub struct PreparedCheckout {
    source: PathBuf,
    path: PathBuf,
    commit: String,
    common: PathBuf,
}

pub(crate) struct CheckedCheckout {
    pub path: PathBuf,
    pub source: PathBuf,
    pub stamp: String,
    pub commit: String,
}

fn identity(path: &Path) -> Option<(String, PathBuf, String)> {
    let output = git(
        path,
        &[
            "rev-parse",
            "--path-format=absolute",
            "--show-toplevel",
            "--git-common-dir",
            "HEAD",
        ],
    )
    .ok()?;
    let mut lines = output.lines();
    let top = lines.next()?;
    let common = PathBuf::from(lines.next()?).canonicalize().ok()?;
    let head = lines.next()?;
    if lines.next().is_some()
        || !head.bytes().all(|byte| byte.is_ascii_hexdigit())
        || Path::new(top).canonicalize().ok()? != path.canonicalize().ok()?
    {
        return None;
    }
    Some((top.to_owned(), common, head.to_owned()))
}

impl PreparedCheckout {
    /// Call only after admission established that another thread owns this folder.
    pub fn prepare(
        source: &Path,
        home: &Path,
        settings: &harness_contracts::ThreadsSettings,
    ) -> Option<Self> {
        if !settings.prepare_checkout
            || !source.join(".git").is_dir()
            || thread_root(source).is_some()
        {
            return None;
        }
        let (_, common, commit) = identity(source)?;
        if common.parent()? != source.canonicalize().ok()? {
            return None;
        }
        let path = thread_directory_with_settings(source, &[source], home, true, settings).ok()?;
        if path == source || thread_root(&path) != Some(path.as_path()) {
            return None;
        }
        let prepared = Self {
            source: source.to_owned(),
            path,
            commit,
            common,
        };
        prepared.clean()?;
        Some(prepared)
    }

    pub fn source(&self) -> &Path {
        &self.source
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn full_index(&self) -> Option<()> {
        // Git status can omit files marked skip-worktree or assume-unchanged.
        let files = git_bytes(&self.path, &["ls-files", "-v", "-z"]).ok()?;
        files
            .split(|b| *b == 0)
            .all(|entry| entry.is_empty() || entry.starts_with(b"H "))
            .then_some(())
    }

    fn clean(&self) -> Option<()> {
        let status = git(
            &self.path,
            &[
                "status",
                "--porcelain=v2",
                "--branch",
                "--no-ahead-behind",
                "--ignored",
                "--untracked-files=all",
                "--ignore-submodules=none",
            ],
        )
        .ok()?;
        let oid = format!("# branch.oid {}", self.commit);
        status
            .lines()
            .eq([oid.as_str(), "# branch.head (detached)"])
            .then_some(())
    }

    fn matches_copy(&self) -> Option<String> {
        let (top, common, commit) = identity(&self.path)?;
        (common == self.common && commit == self.commit).then_some(top)
    }

    pub(crate) fn check(&self) -> Option<CheckedCheckout> {
        let top = std::thread::scope(|scope| {
            let source = scope.spawn(|| identity(&self.source));
            let copy = scope.spawn(|| self.matches_copy());
            let index = scope.spawn(|| self.full_index());
            self.clean()?;
            index.join().ok()??;
            let (_, common, commit) = source.join().ok()??;
            if common != self.common || commit != self.commit {
                return None;
            }
            copy.join().ok()?
        })?;
        let policy = crate::settings::for_project(&Default::default(), &self.source)
            .ok()?
            .roles
            .allowed_providers;
        if policy != thread_providers(&self.path).ok()? {
            return None;
        }
        // The same root and HEAD lines as run_gate::snapshot, with zero changed paths.
        let stamp = crate::run_gate::fnv(&[format!("{top}\n"), format!("{}\n", self.commit)]);
        Some(CheckedCheckout {
            path: self.path.clone(),
            source: self.source.clone(),
            commit: self.commit.clone(),
            stamp,
        })
    }

    pub fn discard(self) {
        if self.matches_copy().is_some() && self.full_index().is_some() && self.clean().is_some() {
            let _ = release_thread_copy(&self.path);
        }
    }
}
