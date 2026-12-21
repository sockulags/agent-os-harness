use super::*;

mod advance;
pub(super) mod validation;
use validation::Git;

/// One unpublished copy. Only a fresh validation can transfer it to a thread.
pub struct PreparedCheckout {
    git: Git,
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

fn identity(git: Git, path: &Path) -> Option<(String, PathBuf, String)> {
    let output = git.query(
        path,
        &[
            "rev-parse",
            "--path-format=absolute",
            "--show-toplevel",
            "--git-common-dir",
            "HEAD",
        ],
    )?;
    let output = std::str::from_utf8(&output).ok()?;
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

impl CheckedCheckout {
    /// Only for a detached root that admission just created. Use HEAD as the
    /// expected baseline. The first turn still reads the actual tree before ACP.
    pub(crate) fn fresh_baseline(path: &Path) -> Option<Self> {
        if thread_root(path)? != path || !path.join(".git").is_file() {
            return None;
        }
        let output = super::command::checkout_bytes(
            path,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--show-toplevel",
                "--git-common-dir",
                "--git-path",
                "hooks/post-checkout",
                "HEAD",
                "--symbolic-full-name",
                "HEAD",
            ],
        )
        .ok()?;
        let mut lines = std::str::from_utf8(&output).ok()?.lines();
        let top = lines.next()?;
        let common = Path::new(lines.next()?);
        let hook = Path::new(lines.next()?);
        let commit = lines.next()?;
        let source = common.parent()?;
        if lines.next()? != "HEAD"
            || lines.next().is_some()
            || !matches!(commit.len(), 40 | 64)
            || !commit.bytes().all(|b| b.is_ascii_hexdigit())
            || Path::new(top).canonicalize().ok()? != path.canonicalize().ok()?
            || common.file_name()? != ".git"
            || !source.is_dir()
            || !hook.is_absolute()
            || hook.try_exists().ok()?
        {
            return None;
        }
        Some(Self::clean_copy(path, source, top, commit.to_owned()))
    }

    fn clean_copy(path: &Path, source: &Path, top: &str, commit: String) -> Self {
        // Match run_gate::snapshot's root and HEAD lines with zero changed paths.
        let stamp = crate::run_gate::fnv(&[format!("{top}\n"), format!("{commit}\n")]);
        Self {
            path: path.to_owned(),
            source: source.to_owned(),
            commit,
            stamp,
        }
    }
}

fn clean_detached(status: &[u8], commit: &str) -> Option<()> {
    let status = std::str::from_utf8(status).ok()?;
    let oid = format!("# branch.oid {commit}");
    status
        .lines()
        .eq([oid.as_str(), "# branch.head (detached)"])
        .then_some(())
}

impl PreparedCheckout {
    /// Call only after admission established that another thread owns this folder.
    pub fn prepare(
        source: &Path,
        home: &Path,
        settings: &harness_contracts::ThreadsSettings,
    ) -> Option<Self> {
        Self::prepare_draft(
            source,
            home,
            &harness_contracts::Settings {
                threads: settings.clone(),
                ..Default::default()
            },
            |_| false,
        )
    }

    pub fn prepare_draft(
        source: &Path,
        home: &Path,
        settings: &harness_contracts::Settings,
        interrupted: impl FnOnce(std::time::Duration) -> bool,
    ) -> Option<Self> {
        Self::prepare_inner(source, home, settings, || true, || false, interrupted)
    }

    /// A send or folder change can arrive while Git is writing the copy.
    /// Do not launch extra configuration or refresh probes in that case.
    pub fn prepare_with_signal(
        source: &Path,
        home: &Path,
        settings: &harness_contracts::Settings,
        signal: &std::sync::mpsc::Receiver<()>,
    ) -> Option<Self> {
        Self::prepare_if_current(source, home, settings, signal, || true)
    }

    /// A send still needs the worktree, but a newer folder selection can
    /// retire a speculative request before Git starts writing it.
    pub fn prepare_if_current(
        source: &Path,
        home: &Path,
        settings: &harness_contracts::Settings,
        signal: &std::sync::mpsc::Receiver<()>,
        current: impl FnOnce() -> bool,
    ) -> Option<Self> {
        use std::sync::mpsc::{RecvTimeoutError, TryRecvError};
        Self::prepare_inner(
            source,
            home,
            settings,
            current,
            || !matches!(signal.try_recv(), Err(TryRecvError::Empty)),
            |delay| !matches!(signal.recv_timeout(delay), Err(RecvTimeoutError::Timeout)),
        )
    }

    fn prepare_inner(
        source: &Path,
        home: &Path,
        settings: &harness_contracts::Settings,
        current: impl FnOnce() -> bool,
        pending: impl FnOnce() -> bool,
        interrupted: impl FnOnce(std::time::Duration) -> bool,
    ) -> Option<Self> {
        if !settings.threads.prepare_checkout
            || !source.join(".git").is_dir()
            || thread_root(source).is_some()
        {
            return None;
        }
        let effective = crate::settings::for_project(settings, source).ok()?;
        crate::run_gate::compile(&effective.gate).ok()?;
        let (_, common, commit) = identity(Git::Normal, source)?;
        if common.parent()? != source.canonicalize().ok()? || !current() {
            return None;
        }
        let path = thread_directory_with_settings(source, &[source], home, true, &settings.threads)
            .ok()?;
        if path == source || thread_root(&path) != Some(path.as_path()) {
            return None;
        }
        // Without an effective config comparison, use the normal launcher.
        // Claim and cleanup still check the actual checkout and full index.
        let requested = pending();
        let prepared = Self {
            git: if requested {
                Git::Normal
            } else {
                Git::for_checkout(&path)
            },
            source: source.to_owned(),
            path,
            commit,
            common,
        };
        // Git for Windows can hash every file again when its mtime and the index
        // share a second. Let Git refresh its own index after that second. A send
        // or navigation interrupts this optional work. Claim always checks status.
        if requested || interrupted(prepared.refresh_delay().unwrap_or_default()) {
            return Some(prepared);
        }
        prepared.clean()?;
        Some(prepared)
    }

    fn refresh_delay(&self) -> Option<std::time::Duration> {
        use std::time::{Duration, SystemTime, UNIX_EPOCH};
        if !cfg!(windows) {
            return None;
        }
        let index = git(
            &self.path,
            &["rev-parse", "--path-format=absolute", "--git-path", "index"],
        )
        .ok()?;
        let written = std::fs::metadata(index.trim_end()).ok()?.modified().ok()?;
        let now = SystemTime::now();
        if written > now {
            return None;
        }
        let seconds = written.duration_since(UNIX_EPOCH).ok()?.as_secs();
        (UNIX_EPOCH + Duration::from_secs(seconds + 1))
            .duration_since(now)
            .ok()
    }

    pub fn source(&self) -> &Path {
        &self.source
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn full_index(&self) -> Option<()> {
        // Git status can omit files marked skip-worktree or assume-unchanged.
        let files = self.git.query(&self.path, &["ls-files", "-v", "-z"])?;
        files
            .split(|b| *b == 0)
            .all(|entry| entry.is_empty() || entry.starts_with(b"H "))
            .then_some(())
    }

    fn clean(&self) -> Option<()> {
        let status = self.git.query(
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
        )?;
        clean_detached(&status, &self.commit)
    }

    fn matches_copy(&self) -> Option<String> {
        let (top, common, commit) = identity(self.git, &self.path)?;
        (common == self.common && commit == self.commit).then_some(top)
    }

    fn verified_pair(&self) -> Option<(String, String)> {
        let pair = std::thread::scope(|scope| {
            let source = scope.spawn(|| identity(self.git, &self.source));
            let copy = scope.spawn(|| self.matches_copy());
            let index = scope.spawn(|| self.full_index());
            self.clean()?;
            index.join().ok()??;
            let (_, common, commit) = source.join().ok()??;
            if common != self.common {
                return None;
            }
            Some((copy.join().ok()??, commit))
        })?;
        let policy = crate::settings::for_project(&Default::default(), &self.source)
            .ok()?
            .roles
            .allowed_providers;
        if policy != thread_providers(&self.path).ok()? {
            return None;
        }
        Some(pair)
    }

    pub(crate) fn check(&self) -> Option<CheckedCheckout> {
        let (top, source) = self.verified_pair()?;
        (self.commit == source).then(|| self.checked(&top))
    }

    fn checked(&self, top: &str) -> CheckedCheckout {
        CheckedCheckout::clean_copy(&self.path, &self.source, top, self.commit.clone())
    }

    pub fn discard(self) {
        if self.matches_copy().is_some() && self.full_index().is_some() && self.clean().is_some() {
            let _ = release_thread_copy(&self.path);
        }
    }
}

#[test]
fn an_early_send_skips_optional_refresh_but_never_accepts_a_modified_copy() {
    let tmp = tempfile::tempdir().unwrap();
    let project = tmp.path().join("repository");
    std::fs::create_dir(&project).unwrap();
    git(&project, &["init", "--quiet"]).unwrap();
    std::fs::write(project.join("original"), "source").unwrap();
    git(&project, &["add", "original"]).unwrap();
    let mut args = IDENTITY.to_vec();
    args.extend(["commit", "-qm", "source"]);
    git(&project, &args).unwrap();
    let mut settings = harness_contracts::Settings::default();
    settings.threads.prepare_checkout = true;
    let copy = PreparedCheckout::prepare_inner(
        &project,
        tmp.path(),
        &settings,
        || true,
        || true,
        |_| panic!("unnecessary refresh"),
    )
    .unwrap();
    assert!(matches!(copy.git, Git::Normal));
    assert!(copy.check().is_some());
    let target = copy.path.join("original");
    std::fs::write(&target, "separate change").unwrap();
    assert!(copy.check().is_none());
    copy.discard();
    assert_eq!(std::fs::read_to_string(target).unwrap(), "separate change");
    assert_eq!(
        std::fs::read_to_string(project.join("original")).unwrap(),
        "source"
    );
    for sent in [true, false] {
        let (tx, rx) = std::sync::mpsc::channel();
        if sent {
            tx.send(()).unwrap();
        }
        drop(tx);
        let copy =
            PreparedCheckout::prepare_with_signal(&project, tmp.path(), &settings, &rx).unwrap();
        assert!(matches!(copy.git, Git::Normal));
        let path = copy.path().to_owned();
        copy.discard();
        assert!(!path.exists());
    }
}

#[test]
fn retired_draft_does_not_register_a_git_worktree_or_run_a_checkout() {
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("project");
    std::fs::create_dir(&project).unwrap();
    git(&project, &["init", "--quiet"]).unwrap();
    std::fs::write(project.join("file"), "one").unwrap();
    git(&project, &["add", "file"]).unwrap();
    let mut args = IDENTITY.to_vec();
    args.extend(["commit", "-qm", "one"]);
    git(&project, &args).unwrap();
    let mut settings = harness_contracts::Settings::default();
    settings.threads.prepare_checkout = true;
    let (send, signal) = std::sync::mpsc::channel();
    // An early send can already be pending when the folder changes.
    send.send(()).unwrap();
    let mut reached = false;
    let before = git(&project, &["worktree", "list", "--porcelain"]).unwrap();
    let retired =
        PreparedCheckout::prepare_if_current(&project, temp.path(), &settings, &signal, || {
            reached = true;
            false
        });
    assert!(reached && retired.is_none());
    assert_eq!(
        git(&project, &["worktree", "list", "--porcelain"]).unwrap(),
        before
    );
    assert!(!temp.path().join("thread-worktrees").exists());
    assert_eq!(signal.try_recv(), Ok(()));
    send.send(()).unwrap();
    let copy =
        PreparedCheckout::prepare_if_current(&project, temp.path(), &settings, &signal, || true)
            .unwrap();
    assert_eq!(
        std::fs::read_to_string(copy.path().join("file")).unwrap(),
        "one"
    );
    assert!(copy.check().is_some());
    copy.discard();
    assert_eq!(
        git(&project, &["worktree", "list", "--porcelain"]).unwrap(),
        before
    );
}
