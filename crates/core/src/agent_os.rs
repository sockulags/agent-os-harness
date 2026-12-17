//! Spec 54 and 55: where the agent-os content comes from. `agentOs.path` is a local folder read
//! as it is. `agentOs.repo` is a Git repository Harness mirrors under `~/.harness/agent-os/`;
//! each commit it uses gets its own read-only folder there, so a fetch never changes the files
//! a running thread reads.

use std::path::{Path, PathBuf};

use harness_contracts::{AgentOsKind, AgentOsSettings, AgentOsSource};
use serde::{Deserialize, Serialize};

use crate::settings_change::{ChangeRequest, SettingsFiles};
use crate::worktree::git;

const UPSTREAM: &str = "https://github.com/sockulags/agent-os.git";
const WORK_PLUGIN: &str = "plugins/agent-os-work";

fn main_settings() -> AgentOsSettings {
    AgentOsSettings {
        repo: Some(UPSTREAM.into()),
        git_ref: Some("main".into()),
        folder: Some(WORK_PLUGIN.into()),
        path: None,
    }
}

fn official_repo(settings: &AgentOsSettings) -> bool {
    settings.path.is_none()
        && settings.repo.as_deref().is_some_and(|url| {
            let url = url.trim_end_matches('/').trim_end_matches(".git");
            matches!(
                url,
                "https://github.com/sockulags/agent-os" | "git@github.com:sockulags/agent-os"
            )
        })
}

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
        let temp = tempfile::NamedTempFile::new_in(&self.dir).map_err(|e| e.to_string())?;
        serde_json::to_writer(temp.as_file(), current).map_err(|e| e.to_string())?;
        temp.persist(&path)
            .map_err(|e| format!("could not write {}: {e}", path.display()))?;
        Ok(())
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

/// Fetch and check the skill before changing the commit used by new threads.
fn prepare(settings: &AgentOsSettings, home: &Path) -> Result<(Checkouts, Current), String> {
    let repo = settings
        .repo
        .as_deref()
        .ok_or("Choose Use latest main to install Agent OS.")?;
    let checkouts = Checkouts::new(home, repo);
    if checkouts.cloned() {
        checkouts.fetch()?;
    } else {
        checkouts.clone_mirror()?;
    }
    let git_ref = settings.git_ref.clone();
    // A tag called main must not shadow the branch.
    let reference = match git_ref.as_deref() {
        Some("main") if official_repo(settings) => Some("refs/heads/main"),
        other => other,
    };
    let commit = checkouts.resolve(reference)?;
    let root = inside(checkouts.checkout(&commit)?, settings.folder.as_deref());
    validate_work(&root)?;
    Ok((checkouts, Current { git_ref, commit }))
}

fn validate_work(root: &Path) -> Result<(), String> {
    let skill =
        crate::mcp::read_playbook(&root.join("skills/work"), "SKILL.md").map_err(|err| {
            format!(
                "Cannot read skills/work/SKILL.md in {}. {err}",
                root.display()
            )
        })?;
    if skill.trim().is_empty() {
        return Err("The Work skill is empty.".into());
    }
    Ok(())
}

pub fn fetch(settings: &AgentOsSettings, home: &Path) -> Result<AgentOsSource, String> {
    if settings.path.is_some() {
        return Err("Local folders are read directly.".into());
    }
    let (checkouts, current) = prepare(settings, home)?;
    checkouts.set_current(&current)?;
    Ok(source(settings, home))
}

/// Switch the repository, ref, plugin folder and local override as one undoable change.
pub fn use_latest_main(home: &Path) -> Result<AgentOsSource, String> {
    install(home, main_settings())
}

fn install(home: &Path, target: AgentOsSettings) -> Result<AgentOsSource, String> {
    let files = SettingsFiles::new(home);
    let previous = crate::settings::load_from(&files.global())?.agent_os;
    if previous == target {
        return fetch(&target, home);
    }
    let (checkouts, current) = prepare(&target, home)?;
    let prior = checkouts.current();
    checkouts.set_current(&current)?;
    if let Err(error) = files.change_if_source(
        ChangeRequest {
            scope: harness_contracts::SettingScope::Global,
            project: None,
            key: "agentOs",
            value: serde_json::to_value(&target).map_err(|e| e.to_string())?,
            reason: "Use the latest Agent OS Work from main",
            thread: None,
        },
        Some(&previous),
    ) {
        if let Some(prior) = prior {
            checkouts.set_current(&prior)?;
        } else {
            std::fs::remove_file(checkouts.dir.join(CURRENT)).map_err(|e| e.to_string())?;
        }
        return Err(error);
    }
    Ok(source(&target, home))
}

/// What the settings page shows about the source. Clones on first use, never fetches.
pub fn source(settings: &AgentOsSettings, home: &Path) -> AgentOsSource {
    let official_repo = official_repo(settings);
    let mut source = AgentOsSource {
        kind: AgentOsKind::Unset,
        official_repo,
        main_active: official_repo
            && settings.git_ref.as_deref() == Some("main")
            && settings.folder.as_deref() == Some(WORK_PLUGIN),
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
            source.problem = folder.as_deref().and_then(|root| validate_work(root).err());
            source.folder = folder.map(|folder| folder.display().to_string());
            source.commit = checkouts.current().map(|current| current.commit);
        }
        Err(problem) => source.problem = Some(problem),
    }
    source.refs = checkouts.refs();
    source
}

#[cfg(test)]
mod tests;
