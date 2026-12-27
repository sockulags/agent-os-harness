//! Which of a builder's files the project changed since the builder started. A builder must never
//! overwrite those, so a file counts as unchanged only when Git answered for it.
//! The number of Git processes does not grow with the number of files.
use super::*;
use std::collections::HashSet;

/// A file the builder changed, and the blob it had when the builder started.
pub(super) struct Change {
    pub(super) path: String,
    before: Option<String>,
}

/// Everything in the worktree that differs from `base`, relative to the repository.
pub(super) fn changes(tree: &Worktree) -> Result<Vec<Change>, String> {
    git(&tree.path, &["add", "-A"])?;
    let raw = git_bytes(
        &tree.path,
        &[
            "diff",
            "--cached",
            "--raw",
            "--no-abbrev",
            "-z",
            "--no-renames",
            &tree.base,
        ],
    )?;
    let raw = std::str::from_utf8(&raw)
        .map_err(|_| "A changed file name cannot be represented in UTF-8.")?;
    let mut fields = raw.split_terminator('\0');
    let mut changes = Vec::new();
    while let Some(entry) = fields.next() {
        // `:<mode before> <mode after> <id before> <id after> <status>`, then the path.
        let mut parts = entry.strip_prefix(':').unwrap_or_default().split(' ');
        let (mode, id) = (parts.next(), parts.nth(1));
        match (mode, id, fields.next()) {
            (Some(mode), Some(id), Some(path)) if is_id(id) => changes.push(Change {
                path: path.to_owned(),
                before: (mode != "000000").then(|| id.to_owned()),
            }),
            _ => return Err("git diff gave an answer Harness does not understand".into()),
        }
    }
    Ok(changes)
}

/// The files that are not in the project as the builder got them.
pub(super) fn moved(changes: &[Change], project: &Path) -> Result<Vec<String>, String> {
    // Only regular files have an id to compare. This follows links, as Git does when it is
    // given the path of one.
    let regular: Vec<bool> = changes
        .iter()
        .map(|change| project.join(&change.path).is_file())
        .collect();
    let files: Vec<&str> = changes
        .iter()
        .zip(&regular)
        .filter(|(_, regular)| **regular)
        .map(|(change, _)| change.path.as_str())
        .collect();
    let mut ids = current_ids(project, &files)?.into_iter();
    // Where the builder replaced a folder with a file, the diff calls that file new.
    let folders: HashSet<&str> = changes
        .iter()
        .filter(|change| change.before.is_some())
        .flat_map(|change| {
            change
                .path
                .match_indices('/')
                .map(|(end, _)| &change.path[..end])
        })
        .collect();
    let mut moved = Vec::new();
    for (change, regular) in changes.iter().zip(regular) {
        let now = if regular {
            ids.next().ok_or("a file was left out of the comparison")?
        } else {
            None
        };
        if change.before != now || folders.contains(change.path.as_str()) {
            moved.push(change.path.clone());
        }
    }
    Ok(moved)
}

/// The blob id of each file as `git add` would store it, so line endings the checkout converted
/// do not count as a change. `None` for a file Git cannot read.
fn current_ids(project: &Path, files: &[&str]) -> Result<Vec<Option<String>>, String> {
    let mut ids = Vec::with_capacity(files.len());
    if files.is_empty() {
        return Ok(ids);
    }
    // Paths on stdin start at the top of the repository, wherever Git was started.
    let prefix = git_bytes(project, &["rev-parse", "--show-prefix"])?;
    let prefix = prefix.strip_suffix(b"\n").unwrap_or(&prefix);
    while ids.len() < files.len() {
        let rest = &files[ids.len()..];
        let mut input = Vec::new();
        for file in rest {
            quote(&mut input, prefix, file);
        }
        let (output, finished) =
            command::answers(project, &["hash-object", "--stdin-paths"], &input)?;
        let answered = ids.len();
        for line in output.split_inclusive(|byte| *byte == b'\n') {
            // A line without an end is cut off, and so is no answer.
            let Some(line) = line.strip_suffix(b"\n") else {
                break;
            };
            let id = std::str::from_utf8(line).unwrap_or_default().trim_end();
            if !is_id(id) {
                return Err("git hash-object gave an answer Harness does not understand".into());
            }
            ids.push(Some(id.to_owned()));
        }
        let count = ids.len() - answered;
        if count > rest.len() || (finished && count < rest.len()) {
            return Err(format!(
                "git hash-object answered for {count} of {} files",
                rest.len()
            ));
        }
        if !finished && count < rest.len() {
            // Git stops at the first file it cannot read. Go on after that one.
            ids.push(None);
        }
    }
    Ok(ids)
}

/// Keep the undo snapshot independent of the platform's command line length limit.
pub(super) fn undo_state(project: &Path, files: &[String]) -> Result<(String, String), String> {
    // ls-files has no stdin path list. Keep the fast path for small selections, and
    // filter NUL-delimited index entries locally when the arguments would be long.
    let index = if files.iter().map(|s| s.len() + 3).sum::<usize>() < 16000 {
        let mut args = vec!["--literal-pathspecs", "ls-files", "--stage", "-z", "--"];
        args.extend(files.iter().map(String::as_str));
        git(project, &args)?
    } else {
        let wanted: HashSet<_> = files.iter().map(String::as_str).collect();
        let raw = git_bytes(project, &["ls-files", "--stage", "-z", "--", "."])?;
        let mut selected = String::new();
        for row in raw.split(|&b| b == 0).filter(|row| !row.is_empty()) {
            let tab = row
                .iter()
                .position(|&b| b == b'\t')
                .ok_or("Invalid Git index record")?;
            if let Ok(path) = std::str::from_utf8(&row[tab + 1..])
                && wanted.contains(path)
            {
                selected.push_str(std::str::from_utf8(row).map_err(|_| "Invalid index entry")?);
                selected.push('\0');
            }
        }
        selected
    };
    let prefix = git_bytes(project, &["rev-parse", "--show-prefix"])?;
    let prefix = prefix.strip_suffix(b"\n").unwrap_or(&prefix);
    let mut input = Vec::new();
    for path in files {
        quote(&mut input, prefix, path);
    }
    let (output, ok) = command::answers(
        project,
        &["hash-object", "--no-filters", "--stdin-paths"],
        &input,
    )?;
    let blobs = String::from_utf8(output).map_err(|_| "Invalid hash-object output")?;
    if !ok || blobs.lines().count() != files.len() || !blobs.lines().all(is_id) {
        return Err("Incomplete undo snapshot".into());
    }
    Ok((index, blobs))
}

fn is_id(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// One path on a line of its own, quoted the way Git reads it back.
fn quote(line: &mut Vec<u8>, prefix: &[u8], file: &str) {
    line.push(b'"');
    for &byte in prefix.iter().chain(file.as_bytes()) {
        if byte < b' ' || matches!(byte, b'"' | b'\\' | 0x7f) {
            line.extend(format!("\\{byte:03o}").bytes());
        } else {
            line.push(byte);
        }
    }
    line.extend(b"\"\n");
}
