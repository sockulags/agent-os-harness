//! The user's own review of a thread's files: what changed, one file at a time, and what is new
//! since they looked last. Nothing here touches the files, the index or a branch.

use std::fs;

use harness_contracts::{ChangeList, ChangedFile, FileChange, FilePatch};

use super::*;
use crate::worktree::git as run;

const MAX_FILES: usize = 2000;
const DIFF: [&str; 6] = [
    "diff",
    "--relative",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-renames",
];

fn commit(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn known(project: &Path, base: &str) -> bool {
    commit(base) && run(project, &["merge-base", "--is-ancestor", base, "HEAD"]).is_ok()
}

/// Where the work began. A review that has started keeps its own base. A thread's own working
/// copy starts where its branch left the remote's main branch. Other threads start with their run.
pub(super) fn base(
    project: &Path,
    state: &RunState,
    wanted: Option<&str>,
) -> Result<String, String> {
    if let Some(base) = wanted.filter(|base| known(project, base)) {
        return Ok(base.to_owned());
    }
    let own_copy = project
        .ancestors()
        .find(|folder| folder.join(".git").exists())
        .is_some_and(|root| root.join(".git").is_file());
    if own_copy && let Ok(fork) = run(project, &["merge-base", "HEAD", "refs/remotes/origin/HEAD"])
    {
        return Ok(fork.trim().to_owned());
    }
    match state.base_commit.as_deref().filter(|b| known(project, b)) {
        Some(base) => Ok(base.to_owned()),
        None => run(project, &["rev-parse", "HEAD"]).map(|head| head.trim().to_owned()),
    }
}

/// A regular file's text, or nothing for a link, a folder, a large file or one that is not text.
fn text(project: &Path, path: &str) -> Option<String> {
    let file = project.join(path);
    let meta = fs::symlink_metadata(&file).ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
        return None;
    }
    String::from_utf8(fs::read(file).ok()?)
        .ok()
        .filter(|text| !text.contains('\0'))
}

/// Git's name for the contents each path has now. `keep` also saves the contents in Git's own
/// store, where they belong to no commit and Git clears them after a while.
fn stamps(project: &Path, paths: &[&str], keep: bool) -> Vec<Option<String>> {
    let regular: Vec<bool> = paths
        .iter()
        .map(|path| {
            !path.contains(['\n', '\r'])
                && fs::symlink_metadata(project.join(path)).is_ok_and(|meta| meta.is_file())
        })
        .collect();
    let input: String = paths
        .iter()
        .zip(&regular)
        .filter(|(_, regular)| **regular)
        .map(|(path, _)| format!("{path}\n"))
        .collect();
    let mut args = vec!["hash-object", "--stdin-paths"];
    if keep {
        args.push("-w");
    }
    let ids = if input.is_empty() {
        String::new()
    } else {
        crate::worktree::git_with_input(project, &args, Some(input.as_bytes())).unwrap_or_default()
    };
    let mut ids = ids.lines().map(str::to_owned);
    regular
        .into_iter()
        .map(|regular| if regular { ids.next() } else { None })
        .collect()
}

/// The changed files below `project`, limited to `only` when given.
fn list(
    project: &Path,
    base: &str,
    only: Option<&str>,
) -> Result<(Vec<ChangedFile>, bool), String> {
    let literal = only.map(|path| format!(":(literal){path}"));
    // What Git tracks goes into a merge, also Harness's own project settings, so all of it shows.
    let tracked = [literal.as_deref().unwrap_or(".")];
    let loose = [tracked[0], OWN[1], OWN[2]];
    let read = |args: &[&str], scope: &[&str]| {
        let (text, truncated) = git_scoped(project, args, scope)?;
        if truncated {
            return Err("Too many files have changed to show them here.".to_owned());
        }
        Ok(text)
    };
    // First, so a file the agent adds to Git meanwhile is in both lists rather than in none.
    let untracked = read(
        &["ls-files", "--others", "--exclude-standard", "-z"],
        &loose,
    )?;
    let names = read(
        &[&DIFF[..], &["--name-status", "-z", base]].concat(),
        &tracked,
    )?;
    let counts = read(&[&DIFF[..], &["--numstat", "-z", base]].concat(), &tracked)?;
    let counts: HashMap<&str, (&str, &str)> = counts
        .split_terminator('\0')
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\t');
            let (added, removed) = (parts.next()?, parts.next()?);
            Some((parts.next()?, (added, removed)))
        })
        .collect();
    let mut files = Vec::new();
    let mut fields = names.split_terminator('\0');
    while let (Some(kind), Some(path)) = (fields.next(), fields.next()) {
        let (added, removed) = counts.get(path).copied().unwrap_or(("-", "-"));
        files.push(ChangedFile {
            path: path.to_owned(),
            kind: match kind {
                _ if added == "-" => FileChange::Binary,
                "A" => FileChange::Added,
                "D" => FileChange::Deleted,
                _ => FileChange::Edited,
            },
            added: added.parse().unwrap_or(0),
            removed: removed.parse().unwrap_or(0),
            stamp: None,
        });
    }
    let total = files.len() + untracked.split_terminator('\0').count();
    for path in untracked
        .split_terminator('\0')
        .take(MAX_FILES.saturating_sub(files.len()))
    {
        let text = text(project, path);
        files.push(ChangedFile {
            path: path.to_owned(),
            kind: text
                .as_ref()
                .map_or(FileChange::Binary, |_| FileChange::Added),
            added: text.map_or(0, |text| text.lines().count() as u32),
            removed: 0,
            stamp: None,
        });
    }
    let whole = total <= MAX_FILES;
    files.sort_by(|a, b| a.path.cmp(&b.path));
    // A file removed from Git but still in the folder is in both lists. What is there now counts.
    files.dedup_by(|next, kept| {
        let same = next.path == kept.path;
        if same && kept.kind == FileChange::Deleted {
            std::mem::swap(next, kept);
        }
        same
    });
    files.truncate(MAX_FILES);
    Ok((files, whole))
}

fn root(store: &ThreadStore, id: &str) -> Result<PathBuf, String> {
    let meta = store.meta(id).map_err(|e| e.to_string())?;
    meta.project
        .map(PathBuf::from)
        .ok_or_else(|| "This thread has no project.".to_owned())
}

pub fn thread_changes(
    store: &ThreadStore,
    id: &str,
    live: Option<RunState>,
    wanted: Option<&str>,
) -> Result<ChangeList, String> {
    let project = root(store, id)?;
    let state = match live {
        Some(state) => state,
        None => store
            .run_state(id)
            .map_err(|e| e.to_string())?
            .unwrap_or_default(),
    };
    let base = base(&project, &state, wanted)?;
    let head = run(&project, &["rev-parse", "HEAD"])?.trim().to_owned();
    let (mut files, whole) = list(&project, &base, None)?;
    let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
    let stamps = stamps(&project, &paths, false);
    for (file, stamp) in files.iter_mut().zip(stamps) {
        file.stamp = stamp;
    }
    // A project may be one folder of a repository, while a merge takes all of it.
    let outside = [&DIFF[..1], &["--name-only", &base]].concat();
    let outside = git_scoped(&project, &outside, &[":/", ":(exclude)."])?.0;
    let whole = whole && outside.is_empty();
    let tracked = ["status", "--porcelain", "--untracked-files=no"];
    let uncommitted = !git_scoped(&project, &tracked, &["."])?.0.is_empty()
        || !git(&project, &["ls-files", "--others", "--exclude-standard"])?
            .0
            .is_empty();
    Ok(ChangeList {
        uncommitted,
        base,
        head,
        files,
        whole,
    })
}

fn changed(project: &Path, base: &str, path: &str) -> Result<ChangedFile, String> {
    if !known(project, base) {
        return Err("The commit this review started from is gone. Refresh the review.".into());
    }
    let (files, _) = list(project, base, Some(path))?;
    files
        .into_iter()
        .find(|file| file.path == path)
        .ok_or_else(|| "This file has no changes any more. Refresh the review.".into())
}

/// Hunks without Git's own header lines.
fn hunks(patch: &str) -> String {
    match patch.starts_with("@@") {
        true => patch.to_owned(),
        false => patch
            .find("\n@@")
            .map_or_else(String::new, |at| patch[at + 1..].to_owned()),
    }
}

/// One file's changes. With `seen`, only what is new since the user saw those contents, as long as
/// Git still has them.
pub fn file_patch(
    store: &ThreadStore,
    id: &str,
    base: &str,
    path: &str,
    seen: Option<&str>,
) -> Result<FilePatch, String> {
    let project = root(store, id)?;
    let file = changed(&project, base, path)?;
    if let Some(seen) = seen.filter(|seen| commit(seen))
        && run(&project, &["cat-file", "-e", seen]).is_ok()
        && let Some(now) = stamps(&project, &[path], true).remove(0)
        && let Ok(patch) = run(&project, &[&DIFF[..], &[seen, &now]].concat())
    {
        return Ok(cut(hunks(&patch), true));
    }
    let literal = format!(":(literal){path}");
    let (patch, truncated) = git_scoped(&project, &[&DIFF[..], &[base]].concat(), &[&literal])?;
    if !patch.is_empty() && file.kind != FileChange::Added {
        let mut patch = cut(hunks(&patch), false);
        patch.cut |= truncated;
        return Ok(patch);
    }
    let text = match file.kind {
        FileChange::Added => text(&project, path).unwrap_or_default(),
        _ => String::new(),
    };
    let lines = text.lines().count();
    let mut patch = String::new();
    if lines > 0 {
        patch = format!("@@ -0,0 +1,{lines} @@\n");
        for line in text.lines() {
            patch.push('+');
            patch.push_str(line);
            patch.push('\n');
        }
    }
    Ok(cut(patch, false))
}

fn cut(mut patch: String, since: bool) -> FilePatch {
    let cut = patch.len() > MAX_BYTES;
    if cut {
        let end = patch[..patch.floor_char_boundary(MAX_BYTES)]
            .rfind('\n')
            .unwrap_or(0);
        patch.truncate(end);
    }
    FilePatch { patch, since, cut }
}

/// Remembers the contents the user has seen, so a later round can show only what is new.
/// Fails when the file is no longer what they saw.
pub fn keep_seen(
    store: &ThreadStore,
    id: &str,
    base: &str,
    path: &str,
    stamp: &str,
) -> Result<(), String> {
    let project = root(store, id)?;
    changed(&project, base, path)?;
    match stamps(&project, &[path], true).remove(0) {
        Some(now) if now == stamp => Ok(()),
        _ => Err("This file changed while you looked at it. Refresh the review.".into()),
    }
}

#[cfg(test)]
mod tests;
