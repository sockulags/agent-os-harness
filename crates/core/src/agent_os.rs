//! Spec 54 and 55: where the agent-os content comes from. `agentOs.path` is a local folder read
//! as it is. `agentOs.repo` is a Git repository Harness mirrors under `~/.harness/agent-os/`;
//! each commit it uses gets its own read-only folder there, so a fetch never changes the files
//! a running thread reads.

use std::path::{Path, PathBuf};

use harness_contracts::{AgentOsKind, AgentOsSettings, AgentOsSource};
use serde::{Deserialize, Serialize};

use crate::worktree::git;

const MIRROR: &str = "repo.git";
const CURRENT: &str = "current.json";

/// The ref and commit new threads use, kept next to the mirror.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Current {
    git_ref: Option<String>,
    commit: String,
}

/// One repository's mirror and checkouts under the Harness home folder.
struct Checkouts {
    dir: PathBuf,
    repo: String,
}

impl Checkouts {
    fn new(home: &Path, repo: &str) -> Self {
        let name: String = repo
            .trim_end_matches(['/', '\\'])
            .rsplit(['/', '\\', ':'])
            .next()
            .unwrap_or("repo")
            .trim_end_matches(".git")
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        let key = crate::run_gate::fnv(&[repo.to_owned()]);
        Self {
            dir: home.join("agent-os").join(format!("{name}-{}", &key[..8])),
            repo: repo.to_owned(),
        }
    }

    fn mirror(&self) -> PathBuf {
        self.dir.join(MIRROR)
    }

    fn cloned(&self) -> bool {
        self.mirror().join("HEAD").is_file()
    }

    fn clone_mirror(&self) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir)
            .map_err(|error| format!("could not create {}: {error}", self.dir.display()))?;
        let mirror = self.mirror();
        git(
            &self.dir,
            &[
                "clone",
                "--bare",
                "--quiet",
                &self.repo,
                &mirror.display().to_string(),
            ],
        )?;
        Ok(())
    }

    fn fetch(&self) -> Result<(), String> {
        git(
            &self.mirror(),
            &[
                "fetch",
                "--quiet",
                "--prune",
                "--tags",
                "origin",
                "+refs/heads/*:refs/heads/*",
            ],
        )
        .map(|_| ())
    }

    fn resolve(&self, git_ref: Option<&str>) -> Result<String, String> {
        let name = git_ref.unwrap_or("HEAD");
        git(
            &self.mirror(),
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                &format!("{name}^{{commit}}"),
            ],
        )
        .map(|out| out.trim().to_owned())
        .map_err(|_| {
            format!(
                "agentOs.ref `{name}` is not a branch, tag or commit of {}",
                self.repo
            )
        })
    }

    fn current(&self) -> Option<Current> {
        let text = std::fs::read_to_string(self.dir.join(CURRENT)).ok()?;
        serde_json::from_str(&text).ok()
    }

    fn set_current(&self, current: &Current) -> Result<(), String> {
        let path = self.dir.join(CURRENT);
        let text = serde_json::to_string(current).unwrap_or_default();
        std::fs::write(&path, text)
            .map_err(|error| format!("could not write {}: {error}", path.display()))
    }

    /// The commit's own folder, made on first use and never changed after.
    fn checkout(&self, commit: &str) -> Result<PathBuf, String> {
        let folder = self.dir.join(&commit[..12.min(commit.len())]);
        if !folder.join(".git").exists() {
            git(
                &self.mirror(),
                &[
                    "worktree",
                    "add",
                    "--quiet",
                    "--detach",
                    &folder.display().to_string(),
                    commit,
                ],
            )?;
        }
        Ok(folder)
    }

    fn refs(&self) -> Vec<String> {
        git(
            &self.mirror(),
            &[
                "for-each-ref",
                "--format=%(refname:short)",
                "refs/heads",
                "refs/tags",
            ],
        )
        .map(|out| out.lines().map(str::to_owned).collect())
        .unwrap_or_default()
    }

    /// The commit new threads use: the one last chosen for this ref, or the ref's commit in
    /// the mirror when the ref changed. Clones the mirror on first use.
    fn commit_in_use(&self, git_ref: Option<&str>) -> Result<String, String> {
        if !self.cloned() {
            self.clone_mirror()?;
        }
        if let Some(current) = self.current()
            && current.git_ref.as_deref() == git_ref
        {
            return Ok(current.commit);
        }
        let commit = self.resolve(git_ref)?;
        self.set_current(&Current {
            git_ref: git_ref.map(str::to_owned),
            commit: commit.clone(),
        })?;
        Ok(commit)
    }
}

fn inside(root: PathBuf, folder: Option<&str>) -> PathBuf {
    match folder.map(str::trim).filter(|folder| !folder.is_empty()) {
        Some(folder) => root.join(folder),
        None => root,
    }
}

/// The folder holding `skills/work/` that a thread starting now reads. None when neither
/// `agentOs.path` nor `agentOs.repo` is set.
pub fn work_root(settings: &AgentOsSettings, home: &Path) -> Result<Option<PathBuf>, String> {
    if let Some(path) = &settings.path {
        return Ok(Some(PathBuf::from(path)));
    }
    let Some(repo) = &settings.repo else {
        return Ok(None);
    };
    let checkouts = Checkouts::new(home, repo);
    let commit = checkouts.commit_in_use(settings.git_ref.as_deref())?;
    let root = checkouts.checkout(&commit)?;
    Ok(Some(inside(root, settings.folder.as_deref())))
}

/// Spec 55: fetches the repository and moves new threads to the ref's newest commit. Threads
/// already running keep their commit's folder.
pub fn fetch(settings: &AgentOsSettings, home: &Path) -> Result<AgentOsSource, String> {
    let repo = settings
        .repo
        .as_deref()
        .ok_or("agentOs.repo is not set, so there is nothing to fetch")?;
    let checkouts = Checkouts::new(home, repo);
    if checkouts.cloned() {
        checkouts.fetch()?;
    } else {
        checkouts.clone_mirror()?;
    }
    let commit = checkouts.resolve(settings.git_ref.as_deref())?;
    checkouts.set_current(&Current {
        git_ref: settings.git_ref.clone(),
        commit,
    })?;
    Ok(source(settings, home))
}

/// What the settings page shows about the source. Clones on first use, never fetches.
pub fn source(settings: &AgentOsSettings, home: &Path) -> AgentOsSource {
    let mut source = AgentOsSource {
        kind: AgentOsKind::Unset,
        folder: None,
        repo: settings.repo.clone(),
        git_ref: settings.git_ref.clone(),
        commit: None,
        refs: Vec::new(),
        problem: None,
    };
    if let Some(path) = &settings.path {
        source.kind = AgentOsKind::Path;
        source.folder = Some(path.clone());
        return source;
    }
    let Some(repo) = &settings.repo else {
        return source;
    };
    source.kind = AgentOsKind::Checkout;
    let checkouts = Checkouts::new(home, repo);
    match work_root(settings, home) {
        Ok(folder) => {
            source.folder = folder.map(|folder| folder.display().to_string());
            source.commit = checkouts.current().map(|current| current.commit);
        }
        Err(problem) => source.problem = Some(problem),
    }
    source.refs = checkouts.refs();
    source
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(dir: &Path, args: &[&str]) {
        let mut all = vec![
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.test",
            "-c",
            "init.defaultBranch=main",
        ];
        all.extend_from_slice(args);
        git(dir, &all).unwrap();
    }

    fn commit(repo: &Path, text: &str, tag: Option<&str>) {
        let work = repo.join("beta").join("skills").join("work");
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("SKILL.md"), text).unwrap();
        run(repo, &["add", "."]);
        run(repo, &["commit", "-q", "-m", text]);
        if let Some(tag) = tag {
            run(repo, &["tag", tag]);
        }
    }

    fn skill(root: &Path) -> String {
        std::fs::read_to_string(root.join("skills").join("work").join("SKILL.md")).unwrap()
    }

    fn settings(repo: &Path, git_ref: Option<&str>) -> AgentOsSettings {
        AgentOsSettings {
            path: None,
            repo: Some(repo.display().to_string()),
            git_ref: git_ref.map(str::to_owned),
            folder: Some("beta".into()),
        }
    }

    #[test]
    fn a_ref_gets_its_own_checkout_and_a_fetch_moves_only_new_threads() {
        let scratch = tempfile::tempdir().unwrap();
        let repo = scratch.path().join("agent-os");
        std::fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q"]);
        commit(&repo, "one", Some("v1"));
        commit(&repo, "two", Some("v2"));
        let home = scratch.path().join("home");

        let first = work_root(&settings(&repo, Some("v1")), &home)
            .unwrap()
            .unwrap();
        assert_eq!(skill(&first), "one");
        let second = work_root(&settings(&repo, Some("v2")), &home)
            .unwrap()
            .unwrap();
        assert_eq!(skill(&second), "two");
        assert_eq!(skill(&first), "one", "the v1 folder stays as it was");

        let main = settings(&repo, Some("main"));
        let before = work_root(&main, &home).unwrap().unwrap();
        assert_eq!(skill(&before), "two");
        commit(&repo, "three", None);
        assert_eq!(
            work_root(&main, &home).unwrap().unwrap(),
            before,
            "no fetch, no change"
        );
        let fetched = fetch(&main, &home).unwrap();
        let after = PathBuf::from(fetched.folder.unwrap());
        assert_eq!(skill(&after), "three");
        assert_eq!(
            skill(&before),
            "two",
            "a running thread's folder never changes"
        );
        assert_eq!(fetched.kind, AgentOsKind::Checkout);
        assert_eq!(fetched.commit.unwrap().len(), 40);
        assert_eq!(fetched.refs, ["main", "v1", "v2"]);
    }

    #[test]
    fn a_path_wins_and_an_unknown_ref_is_a_problem() {
        let scratch = tempfile::tempdir().unwrap();
        let repo = scratch.path().join("agent-os");
        std::fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q"]);
        commit(&repo, "one", Some("v1"));
        let home = scratch.path().join("home");

        let mut local = settings(&repo, Some("v1"));
        local.path = Some("C:/code/beta".into());
        assert_eq!(
            work_root(&local, &home).unwrap(),
            Some(PathBuf::from("C:/code/beta"))
        );
        assert_eq!(source(&local, &home).kind, AgentOsKind::Path);

        let missing = source(&settings(&repo, Some("v9")), &home);
        assert!(
            missing
                .problem
                .unwrap()
                .contains("`v9` is not a branch, tag or commit")
        );
        assert_eq!(missing.refs, ["main", "v1"]);
        assert_eq!(
            source(&AgentOsSettings::default(), &home).kind,
            AgentOsKind::Unset
        );
    }
}
