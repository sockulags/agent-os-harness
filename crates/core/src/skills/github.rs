use super::*;
use crate::worktree::git;

fn validate(repository: &str, branch: &str, folder: &str) -> Result<(), String> {
    let repo = repository.split('/').collect::<Vec<_>>();
    let safe = |s: &str| {
        !s.is_empty()
            && !s.starts_with(['.', '-'])
            && !s.contains("..")
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_'))
    };
    if repo.len() != 2
        || !repo.iter().all(|part| safe(part))
        || !branch.split('/').all(safe)
        || (!folder.is_empty() && !folder.split('/').all(safe))
    {
        return Err("Use owner/repo, a branch or tag and an optional relative folder.".into());
    }
    Ok(())
}

pub(super) fn download(
    home: &Path,
    repository: &str,
    branch: &str,
    folder: &str,
) -> Result<(tempfile::TempDir, Vec<Version>), String> {
    validate(repository, branch, folder)?;
    let packages = home.join("packages");
    std::fs::create_dir_all(&packages).map_err(|e| e.to_string())?;
    let dir = tempfile::Builder::new()
        .prefix("package-")
        .tempdir_in(&packages)
        .map_err(|e| e.to_string())?;
    let url = format!("https://github.com/{repository}.git");
    git(
        dir.path(),
        &[
            "clone",
            "--quiet",
            "--depth",
            "1",
            "--single-branch",
            "--branch",
            branch,
            &url,
            ".",
        ],
    )?;
    let commit = git(dir.path(), &["rev-parse", "HEAD"])?.trim().to_owned();
    let source = SkillRepo {
        repository: repository.into(),
        branch: branch.into(),
        folder: folder.into(),
        commit,
    };
    let versions = collect(&packages, dir.path(), source)?;
    Ok((dir, versions))
}

fn children(root: &Path) -> Vec<PathBuf> {
    root.read_dir()
        .into_iter()
        .flatten()
        .flatten()
        .map(|f| f.path())
        .filter(|p| !p.is_symlink() && p.is_dir() && !p.ends_with(".git"))
        .take(128)
        .collect()
}

fn collect(packages: &Path, checkout: &Path, repo: SkillRepo) -> Result<Vec<Version>, String> {
    let mut base = checkout.to_path_buf();
    for part in repo.folder.split('/').filter(|s| !s.is_empty()) {
        base.push(part);
        if base.is_symlink() {
            return Err("Use a folder inside the repository.".into());
        }
    }
    let mut candidates = vec![base.clone()];
    candidates.extend(children(&base));
    if !base.join("skills").is_symlink() {
        candidates.extend(children(&base.join("skills")))
    }
    let mut versions = Vec::new();
    let mut names = BTreeSet::new();
    for root in candidates {
        if !root.join("SKILL.md").exists() {
            continue;
        }
        let markdown = read_file(&root, "SKILL.md")?;
        let (name, _) = parse(&markdown)?;
        if !names.insert(name) {
            return Err("Duplicate name in package. Choose one skill folder.".into());
        }
        let relative = root.strip_prefix(packages).map_err(|e| e.to_string())?;
        versions.push(Version {
            markdown,
            github: Some(repo.clone()),
            directory: Some(relative.to_string_lossy().to_string()),
        });
    }
    if versions.is_empty() {
        return Err("No SKILL.md found. Select a skill or plugin folder.".into());
    }
    Ok(versions)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_selected_package_is_installed_and_duplicate_names_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let packages = dir.path();
        let checkout = packages.join("package-1");
        let repo = SkillRepo {
            repository: "org/repo".into(),
            branch: "main".into(),
            folder: "plugins/one".into(),
            commit: "abc".into(),
        };
        let add = |folder: &str| {
            let path = checkout.join(folder);
            std::fs::create_dir_all(&path).unwrap();
            std::fs::write(
                path.join("SKILL.md"),
                "---\nname: example\ndescription: Sketch\n---\nDraw",
            )
            .unwrap();
        };
        add("plugins/one/skills/first");
        add("plugins/other/skills/first");
        let found = collect(packages, &checkout, repo.clone()).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(
            packages.join(found[0].directory.as_ref().unwrap()),
            checkout.join("plugins/one/skills/first")
        );
        add("plugins/one/skills/second");
        assert!(collect(packages, &checkout, repo).is_err());
        assert!(validate("org/repo", "feat/one", "plugins/one").is_ok());
        assert!(validate("org/repo", "--option", "").is_err());
        assert!(validate("org/repo", "main", "../other").is_err());
    }
}
