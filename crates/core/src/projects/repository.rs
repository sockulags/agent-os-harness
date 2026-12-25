//! Finds or clones a repository for a project.

use std::path::{Path, PathBuf};
use std::process::Command;

use harness_contracts::{Project, ProjectRepository};

fn output(command: &mut Command) -> Result<String, String> {
    let program = command.get_program().to_string_lossy().into_owned();
    let output = harness_acp::no_window(command)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|error| format!("Could not run {program}: {error}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned());
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_owned())
}

fn git(folder: &Path, args: &[&str]) -> Result<String, String> {
    output(Command::new("git").current_dir(folder).args(args))
}

fn valid(part: &str) -> bool {
    !part.is_empty()
        && !part.starts_with(['-', '.'])
        && part
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}

/// `owner/name`, from that text or from a github.com address.
pub fn github_name(text: &str) -> Option<String> {
    let text = text.trim().trim_end_matches('/');
    let slug = [
        "https://github.com/",
        "ssh://git@github.com/",
        "git@github.com:",
    ]
    .iter()
    .find_map(|start| text.strip_prefix(start))
    .unwrap_or(text);
    let slug = slug.strip_suffix(".git").unwrap_or(slug);
    let (owner, name) = slug.split_once('/')?;
    (valid(owner) && valid(name)).then(|| format!("{owner}/{name}"))
}

/// The repository a folder is in. A thread's own working copy leads to where it came from.
pub fn at(folder: &Path, by_agent: bool) -> Result<ProjectRepository, String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(format!(
            "{} is not a folder on this computer.",
            folder.display()
        ));
    }
    let folder = crate::worktree::origin_project(folder);
    let root = git(&folder, &["rev-parse", "--show-toplevel"])
        .map_err(|_| format!("{} is not a Git repository.", folder.display()))?;
    // Git writes forward slashes on Windows too.
    let root: PathBuf = Path::new(&root).components().collect();
    let github = git(&root, &["remote", "get-url", "origin"])
        .ok()
        .and_then(|url| github_name(&url));
    let name = root.file_name().map_or_else(
        || "repository".into(),
        |name| name.to_string_lossy().into_owned(),
    );
    Ok(ProjectRepository {
        name,
        path: root.display().to_string(),
        github,
        by_agent,
    })
}

/// Whether the signed-in GitHub account can write to it. An agent may only bring in those.
fn is_the_users(name: &str) -> Result<(), String> {
    let answer = output(Command::new("gh").env("GH_HOST", "github.com").args([
        "api",
        &format!("repos/{name}"),
        "--jq",
        ".permissions.push",
    ]))
    .map_err(|error| format!("Could not look up {name} on GitHub: {error}"))?;
    if answer == "true" {
        return Ok(());
    }
    Err(format!(
        "The user cannot write to {name} on GitHub. Ask them to add it themselves if the project needs it."
    ))
}

/// Uses the copy a project already has, or clones with the user's own Git sign-in.
pub fn from_github(
    home: &Path,
    projects: &[Project],
    name: &str,
    by_agent: bool,
) -> Result<ProjectRepository, String> {
    let name = github_name(name).ok_or("Write the GitHub repository as owner/name.")?;
    let known = projects
        .iter()
        .flat_map(|project| &project.repositories)
        .find(|known| {
            known
                .github
                .as_deref()
                .is_some_and(|github| github.eq_ignore_ascii_case(&name))
                && Path::new(&known.path).is_dir()
        });
    if let Some(known) = known {
        return at(Path::new(&known.path), by_agent);
    }
    if by_agent {
        is_the_users(&name)?;
    }
    clone(
        home,
        &name,
        &format!("https://github.com/{name}.git"),
        by_agent,
    )
}

fn clone(home: &Path, name: &str, url: &str, by_agent: bool) -> Result<ProjectRepository, String> {
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let folder = home.join("repositories").join(name);
    if !folder.is_dir() {
        let owner = folder.parent().ok_or("no folder for the repository")?;
        std::fs::create_dir_all(owner).map_err(|error| error.to_string())?;
        // A clone that breaks off leaves no half repository in the final place.
        let part = tempfile::tempdir_in(owner).map_err(|error| error.to_string())?;
        let target = part.path().join("clone");
        output(
            Command::new("git")
                .arg("clone")
                .arg("--")
                .arg(url)
                .arg(&target),
        )
        .map_err(|error| format!("Could not clone {name}: {error}"))?;
        std::fs::rename(&target, &folder).map_err(|error| error.to_string())?;
    }
    let mut found = at(&folder, by_agent)?;
    found.github = Some(name.to_owned());
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repository(folder: &Path) {
        std::fs::create_dir_all(folder).unwrap();
        git(folder, &["init", "-q"]).unwrap();
        git(
            folder,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.com",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "First",
            ],
        )
        .unwrap();
    }

    #[test]
    fn reads_github_names_and_refuses_other_text() {
        for text in [
            "team/app",
            "https://github.com/team/app",
            "https://github.com/team/app.git/",
            "git@github.com:team/app.git",
        ] {
            assert_eq!(github_name(text).as_deref(), Some("team/app"), "{text}");
        }
        for text in [
            "app",
            "../app",
            "team/..",
            "--upload-pack=x/y",
            "team/app/more",
            "https://example.com/team/app",
        ] {
            assert_eq!(github_name(text), None, "{text}");
        }
    }

    #[test]
    fn a_folder_inside_a_repository_leads_to_its_root() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("app");
        repository(&root);
        git(
            &root,
            &["remote", "add", "origin", "git@github.com:team/app.git"],
        )
        .unwrap();
        std::fs::create_dir(root.join("src")).unwrap();
        let found = at(&root.join("src"), true).unwrap();
        assert_eq!(found.name, "app");
        assert_eq!(found.github.as_deref(), Some("team/app"));
        assert!(found.by_agent);
        assert_eq!(
            Path::new(&found.path).canonicalize().unwrap(),
            root.canonicalize().unwrap()
        );
        assert!(
            at(temp.path(), false)
                .unwrap_err()
                .contains("not a Git repository")
        );
        assert!(at(Path::new("app"), false).is_err());
    }

    #[test]
    fn clones_once_and_leaves_nothing_behind_after_a_failure() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source");
        repository(&source);
        let home = temp.path().join("home");
        let failed = clone(
            &home,
            "team/app",
            &temp.path().join("none").display().to_string(),
            false,
        );
        assert!(failed.unwrap_err().contains("Could not clone team/app"));
        assert_eq!(
            home.join("repositories/team").read_dir().unwrap().count(),
            0
        );
        let url = source.display().to_string();
        let first = clone(&home, "team/app", &url, false).unwrap();
        assert_eq!(first.name, "app");
        assert_eq!(first.github.as_deref(), Some("team/app"));
        std::fs::remove_dir_all(&source).unwrap();
        assert_eq!(clone(&home, "team/app", &url, false).unwrap(), first);
    }
}
