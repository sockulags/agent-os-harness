use super::*;
use std::fmt::Write as _;
use std::io::{BufRead, BufReader};
use std::process::Stdio;

// The byte sequence of an existing stamp, including NUL after each part,
// must survive upgrades. Do not retain the formatted paths of a large tree.
struct Stamp(u64);
impl Stamp {
    fn new() -> Self {
        Self(0xcbf2_9ce4_8422_2325)
    }

    fn push(&mut self, part: &str) {
        for byte in part.bytes().chain(std::iter::once(0)) {
            self.0 ^= u64::from(byte);
            self.0 = self.0.wrapping_mul(0x0100_0000_01b3);
        }
    }

    fn finish(self) -> String {
        format!("{:016x}", self.0)
    }
}

pub(crate) fn fnv(parts: &[String]) -> String {
    let mut stamp = Stamp::new();
    for part in parts {
        stamp.push(part);
    }
    stamp.finish()
}

fn modified_ms(meta: &std::fs::Metadata) -> Option<u64> {
    meta.modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|since| since.as_millis() as u64)
}

pub(super) fn mtime_ms(path: &Path) -> Option<u64> {
    modified_ms(&std::fs::metadata(path).ok()?)
}

// Visit paths in Git's exact order. A record can contain tabs, newlines,
// spaces or non-UTF-8 bytes. Only a NUL ends the record.
fn records(mut reader: impl BufRead, project: &Path, mut visit: impl FnMut(&Path)) -> Option<()> {
    let mut record = Vec::new();
    let mut path = project.to_path_buf();
    loop {
        record.clear();
        if reader.read_until(0, &mut record).ok()? == 0 {
            return Some(());
        }
        if record.pop() != Some(0) || record.len() <= 3 || record[2] != b' ' {
            return None;
        }
        path.push(String::from_utf8_lossy(&record[3..]).as_ref());
        visit(&path);
        path.clear();
        path.push(project);
    }
}

// Discard all partial results on malformed output, read failure or Git error.
fn visit_changes(project: &Path, visit: impl FnMut(&Path)) -> Option<()> {
    let mut git = crate::worktree::git_command();
    git.arg("-C").arg(project).args([
        "status",
        "--porcelain=v1",
        "-z",
        "-uall",
        "--no-renames",
        "--",
        ":(top)",
    ]);
    for name in [evidence_dir(project), PROJECT_SETTINGS]
        .into_iter()
        .chain(PLAN_PATHS)
    {
        git.arg(format!(":(top,exclude){name}"));
    }
    let mut child = git
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let result = child
        .stdout
        .take()
        .and_then(|out| records(BufReader::new(out), project, visit));
    if result.is_none() {
        let _ = child.kill();
    }
    child.wait().ok()?.success().then_some(())?;
    result
}

// Review needs the complete list before reading any file contents.
pub(super) fn changed_files(project: &Path) -> Option<Vec<PathBuf>> {
    let mut files = Vec::new();
    visit_changes(project, |p| files.push(p.to_owned()))?;
    Some(files)
}

pub(super) fn snapshot(project: &Path) -> Option<Snapshot> {
    // Keep both line endings in the stamp, including for roots containing newlines.
    let (root, head) = match git(project, &["rev-parse", "--show-toplevel", "HEAD"]) {
        Some(output) => {
            let split = output.trim_end().rfind('\n')? + 1;
            let (root, head) = output.split_at(split);
            (root.to_owned(), Some(head.to_owned()))
        }
        None => (git(project, &["rev-parse", "--show-toplevel"])?, None),
    };
    let commit = head.as_ref().map(|value| value.trim().to_owned());
    let top = PathBuf::from(root.trim_end_matches(['\r', '\n']));
    let mut stamp = Stamp::new();
    stamp.push(&root);
    stamp.push(head.as_deref().unwrap_or("no commit"));
    let mut newest = 0;
    let mut deleted = false;
    let mut part = String::new();
    visit_changes(&top, |file| {
        let meta = std::fs::metadata(file).ok();
        let time = meta.as_ref().and_then(modified_ms).unwrap_or(0);
        if meta.is_none() {
            deleted = true;
            newest = newest.max(file.ancestors().skip(1).find_map(mtime_ms).unwrap_or(0));
        } else {
            newest = newest.max(time);
        }
        part.clear();
        let size = meta.as_ref().map_or(0, std::fs::Metadata::len);
        write!(part, "{}:{size}:{time}", file.display()).expect("write into a string");
        stamp.push(&part);
    })?;
    Some(Snapshot {
        root: top,
        stamp: stamp.finish(),
        commit,
        newest,
        deleted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn keep_paths_intact_across_buffers_and_reject_truncated_status() {
        let raw = b" M tab\tnewline\n.rs\0?? spaces here\0D  raw-\xff\0";
        let mut files = Vec::new();
        let project = Path::new("top");
        records(BufReader::with_capacity(2, raw.as_slice()), project, |p| {
            files.push(p.to_owned())
        })
        .unwrap();
        assert_eq!(
            files,
            [
                project.join("tab\tnewline\n.rs"),
                project.join("spaces here"),
                project.join("raw-\u{fffd}")
            ]
        );
        for invalid in [
            b" M valid\0?? broken".as_slice(),
            b" M \0",
            b" Dmissing-space\0",
            b"\0",
        ] {
            assert!(records(invalid, project, |_| {}).is_none());
        }
    }

    // Reproduce the prior on-disk stamp independently. Keep order, line
    // endings, ignored paths, deletion markers, and the unborn case covered.
    fn previous(project: &Path) -> String {
        let mut parts = vec![
            git(project, &["rev-parse", "--show-toplevel"]).unwrap(),
            git(project, &["rev-parse", "HEAD"]).unwrap_or_else(|| "no commit".into()),
        ];
        let top = PathBuf::from(parts[0].trim_end());
        let output = git(
            &top,
            &[
                "status",
                "--porcelain=v1",
                "-z",
                "-uall",
                "--no-renames",
                "--",
                ":(top)",
                ":(top,exclude).agent-os/evidence",
                ":(top,exclude).harness/settings.json",
                ":(top,exclude)intents",
                ":(top,exclude).agent-os/work",
                ":(top,exclude)CLAUDE.md",
                ":(top,exclude)AGENTS.md",
            ],
        )
        .unwrap();
        for entry in output.split_terminator('\0') {
            let path = top.join(&entry[3..]);
            let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let time = fs::metadata(&path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis());
            parts.push(format!("{}:{size}:{time}", path.display()));
        }
        let hash = parts
            .iter()
            .flat_map(|s| s.bytes().chain([0]))
            .fold(0xcbf29ce484222325_u64, |h, b| {
                (h ^ u64::from(b)).wrapping_mul(1099511628211)
            });
        format!("{hash:016x}")
    }

    #[test]
    fn refresh_all_changes_without_changing_existing_stamps() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path();
        git(project, &["init", "-q"]).unwrap();
        fs::create_dir(project.join("src")).unwrap();
        for path in ["gone", "src/modified", "src/staged"] {
            fs::write(project.join(path), "old").unwrap();
        }
        let check = || {
            let s = snapshot(&project.join("src")).unwrap();
            assert_eq!(s.stamp, previous(project));
            s
        };
        assert!(check().commit.is_none());
        git(project, &["add", "."]).unwrap();
        git(
            project,
            &[
                "-c",
                "user.name=harness",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        let clean = check();
        fs::write(project.join("AGENTS.md"), "plan").unwrap();
        assert_eq!(check().stamp, clean.stamp);
        fs::write(project.join("src/staged"), "stage").unwrap();
        git(project, &["add", "src/staged"]).unwrap();
        fs::write(project.join("src/modified"), "changes").unwrap();
        fs::write(project.join("src/extra å"), "untracked").unwrap();
        fs::remove_file(project.join("gone")).unwrap();
        let changed = check();
        assert!(changed.deleted && changed.newest > 0);
        assert_eq!(changed_files(project).unwrap().len(), 4);
        assert_ne!(clean.stamp, changed.stamp);
        fs::write(project.join("src/modified"), "more changes").unwrap();
        assert_ne!(changed.stamp, check().stamp);
    }
}
