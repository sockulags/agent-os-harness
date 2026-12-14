//! A builder's own git worktree: the project's commit plus its uncommitted changes, so the
//! builder starts from what the main agent sees, and its changes come back as one patch.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// Commits Harness makes inside a worktree carry this identity; they never reach a branch.
const IDENTITY: [&str; 4] = [
    "-c",
    "user.name=Harness",
    "-c",
    "user.email=harness@localhost",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Worktree {
    pub path: PathBuf,
    /// The commit in the worktree that holds the project as the builder got it.
    pub base: String,
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    git_with_input(dir, args, None)
}

pub(crate) fn git_with_input(
    dir: &Path,
    args: &[&str],
    input: Option<&[u8]>,
) -> Result<String, String> {
    let mut child = harness_acp::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(dir)
        .args(args)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("could not run git: {error}"))?;
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        use std::io::Write;
        stdin
            .write_all(input)
            .map_err(|error| format!("could not feed git: {error}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|error| format!("git did not finish: {error}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(format!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

pub(crate) fn git_bytes(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = harness_acp::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .map_err(|error| format!("could not run git: {error}"))?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(format!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

pub fn thread_root(project: &Path) -> Option<&Path> {
    project.ancestors().find(|ancestor| {
        ancestor
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|p| p == "thread-worktrees")
            && ancestor
                .file_name()
                .and_then(|p| p.to_str())
                .is_some_and(|p| p.starts_with("thread-"))
    })
}

/// The folder a parallel thread's copy stands for. Project memory and local settings live
/// there, because a copy starts at HEAD and Git may ignore those files.
pub fn origin_project(project: &Path) -> PathBuf {
    let Some(root) = thread_root(project) else {
        return project.to_owned();
    };
    let origin = git(
        root,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )
    .ok()
    .map(|dir| PathBuf::from(dir.trim_end()))
    .filter(|dir| dir.file_name().is_some_and(|name| name == ".git"))
    .and_then(|dir| dir.parent().map(Path::to_path_buf));
    match (origin, project.strip_prefix(root)) {
        (Some(origin), Ok(relative)) if origin.join(relative).is_dir() => origin.join(relative),
        _ => project.to_owned(),
    }
}

pub(crate) fn thread_providers(project: &Path) -> Result<Option<Vec<String>>, String> {
    let Some(root) = thread_root(project) else {
        return Ok(None);
    };
    let path = root.with_extension("providers.json");
    match std::fs::read(&path) {
        Ok(data) => serde_json::from_slice(&data)
            .map(Some)
            .map_err(|e| format!("{}: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// A second thread starts at HEAD. Copying a live checkout could capture half an edit.
/// Persist the actual folder in thread metadata so reopening never redirects edits.
pub fn thread_directory(
    project: &Path,
    occupied: &[&Path],
    home: &Path,
    new_thread: bool,
) -> Result<PathBuf, String> {
    thread_directory_with_settings(project, occupied, home, new_thread, &Default::default())
}

pub fn thread_directory_with_settings(
    project: &Path,
    occupied: &[&Path],
    home: &Path,
    new_thread: bool,
    threads: &harness_contracts::ThreadsSettings,
) -> Result<PathBuf, String> {
    if occupied.is_empty() {
        return Ok(project.to_owned());
    }
    let resolve = |path: &Path| {
        path.canonicalize()
            .map_err(|e| format!("Cannot resolve {}: {e}", path.display()))
    };
    let folder = resolve(project)?;
    let root = git(project, &["rev-parse", "--show-toplevel"])
        .ok()
        .map(|path| PathBuf::from(path.trim_end()));
    let boundary = match &root {
        Some(path) => resolve(path)?,
        None => folder.clone(),
    };
    let mut shared = false;
    for path in occupied {
        let other = resolve(path)?;
        if other.starts_with(&boundary) || boundary.starts_with(&other) {
            shared = true;
            break;
        }
    }
    if !shared {
        return Ok(project.to_owned());
    }
    if !new_thread {
        return Err("Another thread is using this checkout. Start a new thread for an isolated copy or wait for it to finish.".into());
    }
    let root = root.ok_or("This folder is in use. Parallel work in the same folder needs a Git repository with a commit.")?;
    let relative = folder.strip_prefix(&boundary).map_err(|e| e.to_string())?;
    if !relative.as_os_str().is_empty() {
        let object = format!("HEAD:{}", relative.to_string_lossy().replace('\\', "/"));
        git(&root, &["cat-file", "-e", &object])
            .map_err(|_| "The selected subfolder is not in HEAD.")?;
    }
    let parent = home.join("thread-worktrees");
    std::fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    if resolve(&parent)?.starts_with(&boundary) {
        return Err("Cannot place a worktree inside the active project.".into());
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let target = parent.join(format!("thread-{stamp:x}"));
    // The local provider policy may be ignored by Git. Keep it outside the checkout.
    let base = harness_contracts::Settings {
        threads: threads.clone(),
        ..Default::default()
    };
    let settings = crate::settings::for_project(&base, project)?;
    let allowed = settings.roles.allowed_providers;
    if let Some(allowed) = allowed {
        let policy = serde_json::to_vec(&allowed).map_err(|e| e.to_string())?;
        std::fs::write(target.with_extension("providers.json"), policy)
            .map_err(|e| e.to_string())?;
    }
    git(
        &root,
        &[
            "-c",
            &format!("checkout.workers={}", settings.threads.checkout_workers),
            "worktree",
            "add",
            "--detach",
            "--quiet",
            &target.to_string_lossy(),
            "HEAD",
        ],
    )?;
    Ok(target.join(relative))
}

/// Removes a parallel thread's copy once nothing in it can be lost: no uncommitted or
/// untracked files, and its commit is reachable from a branch or tag. Returns whether the
/// copy is gone. Anything else stays for Lucas to bring back by hand.
pub fn release_thread_copy(directory: &Path) -> Result<bool, String> {
    let Some(root) = thread_root(directory) else {
        return Ok(false);
    };
    let policy = root.with_extension("providers.json");
    if !root.exists() {
        let _ = std::fs::remove_file(policy);
        return Ok(true);
    }
    let changes = git(root, &["status", "--porcelain", "--untracked-files=all"])?;
    if !changes.trim().is_empty() {
        return Ok(false);
    }
    let head = git(root, &["rev-parse", "HEAD"])?;
    let refs = git(
        root,
        &[
            "for-each-ref",
            "--contains",
            head.trim(),
            "--format=%(refname)",
        ],
    )?;
    if refs.trim().is_empty() {
        return Ok(false);
    }
    let origin = origin_project(root);
    if origin == root {
        return Ok(false);
    }
    git(&origin, &["worktree", "remove", &root.to_string_lossy()])?;
    let _ = std::fs::remove_file(policy);
    Ok(true)
}

/// Makes a worktree at `path` from the project's HEAD and copies the project's uncommitted
/// changes and untracked files into it.
pub fn create(project: &Path, path: &Path) -> Result<Worktree, String> {
    git(project, &["rev-parse", "--verify", "HEAD"])
        .map_err(|_| "a builder needs a git repository with at least one commit".to_owned())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
    }
    let target = path.to_string_lossy();
    git(
        project,
        &["worktree", "add", "--detach", "--quiet", &target, "HEAD"],
    )?;
    let changes = git_bytes(project, &["diff", "HEAD", "--binary"])?;
    if !changes.is_empty() {
        git_with_input(path, &["apply", "--binary", "-"], Some(&changes))?;
    }
    let untracked = git(
        project,
        &["ls-files", "--others", "--exclude-standard", "-z"],
    )?;
    for name in untracked.split('\0').filter(|name| !name.is_empty()) {
        let to = path.join(name);
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
        }
        std::fs::copy(project.join(name), &to)
            .map_err(|error| format!("could not copy {name} into the worktree: {error}"))?;
    }
    let base = snapshot(path, "the project as the builder got it")?;
    Ok(Worktree {
        path: path.to_path_buf(),
        base,
    })
}

/// Commits everything in the worktree on its detached HEAD and returns the commit.
fn snapshot(path: &Path, message: &str) -> Result<String, String> {
    git(path, &["add", "-A"])?;
    let mut args: Vec<&str> = IDENTITY.to_vec();
    args.extend([
        "commit",
        "--quiet",
        "--allow-empty",
        "--no-verify",
        "-m",
        message,
    ]);
    git(path, &args)?;
    Ok(git(path, &["rev-parse", "HEAD"])?.trim().to_owned())
}

/// Retain just the last accepted patch. Only edits of existing files can be
/// reversed here. Adding or removing paths needs a separate review.
pub(crate) struct AcceptedEdit {
    patch: Vec<u8>,
    files: Vec<String>,
    snapshot: Vec<String>,
}

impl AcceptedEdit {
    fn snapshot(project: &Path, files: &[String]) -> Result<Vec<String>, String> {
        for name in files {
            let file = project.join(name);
            if !file.is_file() || file.is_symlink() {
                return Err(format!("{name} is no longer a regular file"));
            }
        }
        let mut index = vec!["--literal-pathspecs", "ls-files", "--stage", "--"];
        let mut blobs = vec!["hash-object", "--no-filters", "--"];
        index.extend(files.iter().map(String::as_str));
        blobs.extend(files.iter().map(String::as_str));
        Ok(vec![
            git(project, &["rev-parse", "HEAD", "--abbrev-ref", "HEAD"])?,
            git(project, &index)?,
            git(project, &blobs)?,
        ])
    }

    pub(crate) fn undo(&self, project: &Path) -> Result<(), String> {
        if self.snapshot != Self::snapshot(project, &self.files)? {
            return Err(
                "The commit, staging area or an affected file changed. Nothing was undone.".into(),
            );
        }
        git_with_input(
            project,
            &["apply", "--reverse", "--binary", "-"],
            Some(&self.patch),
        )?;
        Ok(())
    }
}

impl Worktree {
    /// Files the builder changed, added or deleted, relative to the project.
    pub fn changed_files(&self) -> Result<Vec<String>, String> {
        git(&self.path, &["add", "-A"])?;
        let paths = git_bytes(
            &self.path,
            &[
                "diff",
                "--cached",
                "--name-only",
                "-z",
                "--no-renames",
                &self.base,
            ],
        )?;
        Ok(std::str::from_utf8(&paths)
            .map_err(|_| "A changed file name cannot be represented in UTF-8.")?
            .split_terminator('\0')
            .map(str::to_owned)
            .collect())
    }

    /// Spec 32, `accept_worker`: applies the builder's changes to the project's working tree.
    /// Refuses, and changes nothing, when the project changed one of those files since the
    /// builder started.
    pub fn accept(&self, project: &Path) -> Result<Vec<String>, String> {
        self.accept_with_undo(project).map(|(files, _)| files)
    }

    pub(crate) fn accept_with_undo(
        &self,
        project: &Path,
    ) -> Result<(Vec<String>, Option<AcceptedEdit>), String> {
        let files = self.changed_files()?;
        if files.is_empty() {
            return Ok((files, None));
        }
        let mut moved = Vec::new();
        for file in &files {
            // Blob ids, so line endings the checkout converted do not count as a change.
            let then = git(&self.path, &["rev-parse", &format!("{}:{file}", self.base)])
                .ok()
                .map(|id| id.trim().to_owned());
            let on_disk = project.join(file);
            let now = if on_disk.exists() {
                let path = on_disk.to_string_lossy();
                git(project, &["hash-object", "--path", file, &path])
                    .ok()
                    .map(|id| id.trim().to_owned())
            } else {
                None
            };
            if then != now {
                moved.push(file.clone());
            }
        }
        if !moved.is_empty() {
            return Err(format!(
                "the project changed these files since the builder started, so its changes were not applied: {}. Bring them together by hand, or start a new builder from the project as it is now.",
                moved.join(", ")
            ));
        }
        let patch = git_bytes(
            &self.path,
            &["diff", "--cached", "--binary", "--no-renames", &self.base],
        )?;
        git_with_input(project, &["apply", "--binary", "-"], Some(&patch))?;
        let only_edits = !patch.split(|b| *b == b'\n').any(|line| {
            line.starts_with(b"new file mode ")
                || line.starts_with(b"deleted file mode ")
                || line.starts_with(b"old mode ")
        });
        let undo = if only_edits {
            AcceptedEdit::snapshot(project, &files)
                .ok()
                .map(|snapshot| AcceptedEdit {
                    files: files.clone(),
                    snapshot,
                    patch,
                })
        } else {
            None
        };
        Ok((files, undo))
    }

    /// Removes the worktree and its folder.
    pub fn remove(&self, project: &Path) -> Result<(), String> {
        let target = self.path.to_string_lossy();
        git(project, &["worktree", "remove", "--force", &target]).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("project");
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::write(project.join("src").join("lib.rs"), "fn a() {}\n").unwrap();
        std::fs::write(project.join("README.md"), "readme\n").unwrap();
        git(&project, &["init", "-q"]).unwrap();
        // Byte-exact comparisons below; line ending conversion is the platform's business.
        git(&project, &["config", "core.autocrlf", "false"]).unwrap();
        git(&project, &["add", "."]).unwrap();
        let mut args = IDENTITY.to_vec();
        args.extend(["commit", "-q", "-m", "start"]);
        git(&project, &args).unwrap();
        dir
    }

    #[test]
    fn parallel_threads_keep_the_selected_subfolder_and_never_share_edits() {
        let repo = repo();
        let other = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let project = repo.path().join("project");
        let src = project.join("src");
        std::fs::write(src.join("lib.rs"), "work in progress").unwrap();
        std::fs::create_dir(src.join(".harness")).unwrap();
        std::fs::write(
            src.join(".harness/settings.json"),
            r#"{"roles":{"allowedProviders":["first"]}}"#,
        )
        .unwrap();
        let occupied = [project.as_path()];
        assert_eq!(
            thread_directory(other.path(), &occupied, home.path(), true).unwrap(),
            other.path()
        );
        assert!(thread_directory(&src, &occupied, home.path(), false).is_err());
        assert!(thread_directory(other.path(), &[other.path()], home.path(), true).is_err());
        let copy = thread_directory(&src, &occupied, home.path(), true).unwrap();
        assert_eq!(
            std::fs::read_to_string(copy.join("lib.rs")).unwrap().trim(),
            "fn a() {}"
        );
        let policy = crate::settings::for_project(&Default::default(), &copy).unwrap();
        assert_eq!(policy.roles.allowed_providers.unwrap(), ["first"]);
        std::fs::write(copy.join("lib.rs"), "parallel").unwrap();
        assert_eq!(
            std::fs::read_to_string(src.join("lib.rs")).unwrap(),
            "work in progress"
        );
        assert_eq!(
            thread_directory(&copy, &occupied, home.path(), false).unwrap(),
            copy
        );
    }

    #[test]
    fn a_parallel_copy_shares_its_origin_settings_and_memory() {
        let repo = repo();
        let home = tempfile::tempdir().unwrap();
        let project = repo.path().join("project");
        let src = project.join("src");
        std::fs::create_dir(src.join(".harness")).unwrap();
        std::fs::write(
            src.join(".harness/settings.json"),
            r#"{"gate":{"planFirst":false}}"#,
        )
        .unwrap();
        let copy = thread_directory(&src, &[project.as_path()], home.path(), true).unwrap();
        assert!(!copy.join(".harness").exists());
        assert_eq!(
            origin_project(&copy).canonicalize().unwrap(),
            src.canonicalize().unwrap()
        );
        let settings = crate::settings::for_project(&Default::default(), &copy).unwrap();
        assert!(!settings.gate.plan_first);
        let change = |revision| harness_contracts::MemoryChange {
            revision,
            index: None,
            text: Some("Use the shared client".into()),
        };
        crate::memory::change(home.path(), &src, "a", change(0)).unwrap();
        let shared = crate::memory::read(home.path(), &copy).unwrap();
        assert_eq!(shared.entries.len(), 1);
        assert_eq!(origin_project(&src), src);
    }

    #[test]
    fn archiving_removes_only_a_copy_with_nothing_to_lose() {
        let repo = repo();
        let home = tempfile::tempdir().unwrap();
        let project = repo.path().join("project");
        let copy = thread_directory(&project, &[project.as_path()], home.path(), true).unwrap();
        std::fs::write(copy.join("draft.txt"), "keep me").unwrap();
        assert!(!release_thread_copy(&copy).unwrap());
        std::fs::remove_file(copy.join("draft.txt")).unwrap();
        let mut args = IDENTITY.to_vec();
        args.extend(["commit", "-q", "--allow-empty", "-m", "detached work"]);
        git(&copy, &args).unwrap();
        assert!(!release_thread_copy(&copy).unwrap());
        git(&copy, &["branch", "kept"]).unwrap();
        assert!(release_thread_copy(&copy).unwrap());
        assert!(!copy.exists());
        assert!(!release_thread_copy(&project).unwrap());
        assert!(project.exists());
    }

    #[test]
    fn undo_preserves_existing_changes_and_refuses_a_later_human_edit() {
        let dir = repo();
        let project = dir.path().join("project");
        let file = project.join("README.md");
        std::fs::write(&file, "existing edit\n").unwrap();
        let tree = create(&project, &dir.path().join("w1")).unwrap();
        std::fs::write(tree.path.join("README.md"), "builder edit\n").unwrap();
        let (_, edit) = tree.accept_with_undo(&project).unwrap();
        let edit = edit.unwrap();
        std::fs::write(&file, "human edit\n").unwrap();
        assert!(edit.undo(&project).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "human edit\n");
        std::fs::write(&file, "builder edit\n").unwrap();
        std::fs::write(project.join("notes.txt"), "keep\n").unwrap();
        edit.undo(&project).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "existing edit\n");
        assert_eq!(
            std::fs::read_to_string(project.join("notes.txt")).unwrap(),
            "keep\n"
        );
        assert!(edit.undo(&project).is_err());
    }

    #[test]
    fn the_worktree_starts_from_the_project_as_it_is_and_its_changes_come_back() {
        let dir = repo();
        let project = dir.path().join("project");
        std::fs::write(project.join("README.md"), "readme, edited\n").unwrap();
        std::fs::write(project.join("notes.txt"), "untracked\n").unwrap();

        let tree = create(&project, &dir.path().join("trees").join("w1")).unwrap();
        assert_eq!(
            std::fs::read_to_string(tree.path.join("README.md")).unwrap(),
            "readme, edited\n"
        );
        assert_eq!(
            std::fs::read_to_string(tree.path.join("notes.txt")).unwrap(),
            "untracked\n"
        );
        assert!(tree.changed_files().unwrap().is_empty());

        std::fs::write(tree.path.join("src").join("lib.rs"), "fn b() {}\n").unwrap();
        std::fs::write(tree.path.join("src").join("new.rs"), "fn c() {}\n").unwrap();
        std::fs::remove_file(tree.path.join("notes.txt")).unwrap();
        let mut files = tree.changed_files().unwrap();
        files.sort();
        assert_eq!(files, ["notes.txt", "src/lib.rs", "src/new.rs"]);

        tree.accept(&project).unwrap();
        assert_eq!(
            std::fs::read_to_string(project.join("src").join("lib.rs")).unwrap(),
            "fn b() {}\n"
        );
        assert!(project.join("src").join("new.rs").exists());
        assert!(!project.join("notes.txt").exists());
        assert_eq!(
            std::fs::read_to_string(project.join("README.md")).unwrap(),
            "readme, edited\n",
            "the project's own edit stays"
        );
        let head = git(&project, &["log", "--oneline"]).unwrap();
        assert_eq!(
            head.lines().count(),
            1,
            "nothing was committed in the project"
        );

        tree.remove(&project).unwrap();
        assert!(!tree.path.exists());
    }

    #[test]
    fn a_file_the_project_changed_meanwhile_stops_the_accept() {
        let dir = repo();
        let project = dir.path().join("project");
        let tree = create(&project, &dir.path().join("trees").join("w1")).unwrap();
        std::fs::write(tree.path.join("src").join("lib.rs"), "fn builder() {}\n").unwrap();
        std::fs::write(tree.path.join("README.md"), "builder readme\n").unwrap();
        std::fs::write(project.join("src").join("lib.rs"), "fn main_agent() {}\n").unwrap();

        let refusal = tree.accept(&project).unwrap_err();
        assert!(refusal.contains("src/lib.rs"), "{refusal}");
        assert!(!refusal.contains("README.md"), "{refusal}");
        assert_eq!(
            std::fs::read_to_string(project.join("README.md")).unwrap(),
            "readme\n",
            "nothing was applied"
        );
        tree.remove(&project).unwrap();
    }

    #[test]
    fn a_folder_without_git_cannot_get_a_worktree() {
        let dir = tempfile::tempdir().unwrap();
        let refusal = create(dir.path(), &dir.path().join("w1")).unwrap_err();
        assert!(refusal.contains("git repository"), "{refusal}");
    }
}
