use crate::worktree::{git, git_bytes, git_with_input};
use harness_contracts::{CheckpointAction, CheckpointView};
use std::path::Path;

fn list(root: &Path, prefix: &str) -> Result<Vec<String>, String> {
    let names = git(
        root,
        &[
            "for-each-ref",
            "--sort=-refname",
            "--format=%(refname) %(objectname)",
            prefix,
        ],
    )?;
    Ok(names
        .lines()
        .filter_map(|line| {
            let (point, hash) = line.strip_prefix(prefix)?.split_once(' ')?;
            (point.ends_with(hash)
                && point.split('-').count() == 3
                && point
                    .split('-')
                    .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_hexdigit())))
            .then(|| point.to_owned())
        })
        .collect())
}

fn clean_index(root: &Path) -> Result<(), String> {
    git(root, &["diff", "--cached", "--quiet", "HEAD", "--"]).map_err(|_| {
        "Some changes are staged in Git. Commit or unstage them, or open the checkpoint in its own working copy.".to_owned()
    })?;
    Ok(())
}

fn capture(root: &Path, prefix: &str) -> Result<String, String> {
    clean_index(root)?;
    let base = git(root, &["rev-parse", "HEAD"])?;
    let base = base.trim();
    let paths = git(
        root,
        &["diff", "--name-only", "--no-renames", "-z", "HEAD", "--"],
    )?;
    if paths.split_terminator('\0').any(|p| {
        p.split('/')
            .any(|part| matches!(part, ".harness" | ".agent-os"))
    }) {
        return Err("Private Harness files cannot be checkpointed.".into());
    }
    let snapshot = if paths.is_empty() {
        base.to_owned()
    } else {
        git(root, &["stash", "create", "Harness checkpoint"])?
            .trim()
            .to_owned()
    };
    if snapshot.is_empty() {
        return Err(
            "The files changed while the checkpoint was saved. Pause the work and save again."
                .into(),
        );
    }
    let stamp = crate::clock::now_utc().replace(['-', ':', 'T', 'Z', '.'], "");
    let point = format!("{stamp}-{base}-{snapshot}");
    git(
        root,
        &["update-ref", &format!("{prefix}{point}"), &snapshot, ""],
    )?;
    Ok(point)
}

fn patch(root: &Path, from: &str, to: &str) -> Result<Vec<u8>, String> {
    git_bytes(
        root,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--binary",
            from,
            to,
            "--",
        ],
    )
}

pub fn handle(
    home: &Path,
    root: &Path,
    thread: &str,
    active: &[std::path::PathBuf],
    action: CheckpointAction,
) -> Result<CheckpointView, String> {
    if matches!(
        action,
        CheckpointAction::Save | CheckpointAction::Restore { .. }
    ) {
        let occupied = active.iter().map(|p| p.as_path()).collect::<Vec<_>>();
        crate::worktree::thread_directory(root, &occupied, home, false)?;
    }
    if thread.is_empty()
        || !thread
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Invalid thread.".into());
    }
    if !git(root, &["rev-parse", "--show-prefix"])?
        .trim()
        .is_empty()
    {
        return Err("Open the repository root to use checkpoints.".into());
    }
    let prefix = format!("refs/harness/checkpoints/{thread}/");
    let mut points = list(root, &prefix)?;
    let mut diff = String::new();
    let mut folder = None;
    match action {
        CheckpointAction::List => {}
        CheckpointAction::Save => {
            capture(root, &prefix)?;
            points = list(root, &prefix)?;
        }
        CheckpointAction::Compare {
            ref point,
            ref latest,
        }
        | CheckpointAction::Restore {
            ref point,
            ref latest,
        }
        | CheckpointAction::Fork {
            ref point,
            ref latest,
        } => {
            if points.first() != Some(latest) || !points.contains(point) {
                return Err("The checkpoint list changed. Refresh before continuing.".into());
            }
            let parse = |value: &str| -> Result<(String, String), String> {
                let parts: Vec<_> = value.split('-').collect();
                if parts.len() != 3
                    || ![parts[1], parts[2]]
                        .iter()
                        .all(|s| matches!(s.len(), 40 | 64))
                {
                    return Err("Invalid checkpoint.".into());
                }
                Ok((parts[1].into(), parts[2].into()))
            };
            let (base, target) = parse(point)?;
            let (last_base, current) = parse(latest)?;
            if matches!(action, CheckpointAction::Fork { .. }) {
                let checkout = crate::worktree::thread_directory(root, &[root], home, true)?;
                git(&checkout, &["switch", "--detach", &base])?;
                let data = patch(root, &base, &target)?;
                if !data.is_empty() {
                    git_with_input(&checkout, &["apply", "--binary", "-"], Some(&data))?;
                }
                folder = Some(checkout.to_string_lossy().into_owned());
            } else if matches!(action, CheckpointAction::Compare { .. }) {
                diff = git(
                    root,
                    &[
                        "diff",
                        "--no-ext-diff",
                        "--no-textconv",
                        "--no-renames",
                        &current,
                        &target,
                        "--",
                    ],
                )?;
            } else {
                if base != last_base || git(root, &["rev-parse", "HEAD"])?.trim() != base {
                    return Err("There are new commits since the checkpoint. Open it in its own working copy instead.".into());
                }
                clean_index(root)?;
                git(root, &["diff", "--quiet", &current, "--"]).map_err(|_| {
                    "Files changed since the latest checkpoint. Nothing was restored.".to_owned()
                })?;
                git(
                    root,
                    &[
                        "diff",
                        "--quiet",
                        "--no-renames",
                        "--diff-filter=ACDRTUXB",
                        &current,
                        &target,
                        "--",
                    ],
                )
                .map_err(|_| {
                    "Restoring here cannot add or remove files, and this checkpoint would. Open the checkpoint in its own working copy instead."
                        .to_owned()
                })?;
                let data = patch(root, &current, &target)?;
                if !data.is_empty() {
                    git_with_input(root, &["apply", "--check", "--binary", "-"], Some(&data))?;
                    git_with_input(root, &["apply", "--binary", "-"], Some(&data))?;
                }
            }
        }
    }
    Ok(CheckpointView {
        points,
        diff,
        folder,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use CheckpointAction::*;

    #[test]
    fn fork_is_separate_and_restore_refuses_manual_edits() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("repo");
        std::fs::create_dir(&root).unwrap();
        git(&root, &["init", "-q"]).unwrap();
        git(&root, &["config", "user.name", "Test"]).unwrap();
        git(&root, &["config", "user.email", "test@example.invalid"]).unwrap();
        let path = root.join("value");
        std::fs::write(&path, "base\n").unwrap();
        git(&root, &["add", "value"]).unwrap();
        git(&root, &["commit", "-qm", "base"]).unwrap();
        let run = |action| handle(temp.path(), &root, "thread1", &[], action);
        std::fs::write(&path, "first\n").unwrap();
        let point = run(Save).unwrap().points[0].clone();
        std::fs::write(&path, "second\n").unwrap();
        let latest = run(Save).unwrap().points[0].clone();
        assert!(
            run(Compare {
                point: point.clone(),
                latest: latest.clone()
            })
            .unwrap()
            .diff
            .contains("+first")
        );
        for action in [
            Save,
            Restore {
                point: point.clone(),
                latest: latest.clone(),
            },
        ] {
            let error = handle(
                temp.path(),
                &root,
                "thread1",
                &[temp.path().join("repo/.")],
                action,
            )
            .unwrap_err();
            assert!(error.contains("Another thread"), "{error}");
        }
        assert_eq!(std::fs::read_to_string(&path).unwrap().trim(), "second");
        let fork = run(Fork {
            point: point.clone(),
            latest: latest.clone(),
        })
        .unwrap()
        .folder
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(Path::new(&fork).join("value"))
                .unwrap()
                .trim(),
            "first"
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap().trim(), "second");
        let restore = || {
            run(Restore {
                point: point.clone(),
                latest: latest.clone(),
            })
        };
        std::fs::write(&path, "manual\n").unwrap();
        assert!(restore().is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap().trim(), "manual");
        std::fs::write(&path, "second\n").unwrap();
        restore().unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap().trim(), "first");
        assert!(git(&root, &["diff", "--cached"]).unwrap().is_empty());
    }
}
