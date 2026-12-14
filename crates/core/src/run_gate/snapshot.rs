use super::*;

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
    let files = changed_files(&top)?;
    let mut parts = vec![root, head.unwrap_or_else(|| "no commit".into())];
    let mut newest = 0;
    let mut deleted = false;
    for file in files {
        let meta = std::fs::metadata(&file).ok();
        let time = mtime_ms(&file).unwrap_or(0);
        if meta.is_none() {
            deleted = true;
            // The deleted path no longer has a timestamp. Check its nearest surviving directory.
            newest = newest.max(file.ancestors().skip(1).find_map(mtime_ms).unwrap_or(0));
        } else {
            newest = newest.max(time);
        }
        parts.push(format!(
            "{}:{}:{}",
            file.display(),
            meta.as_ref().map_or(0, std::fs::Metadata::len),
            time
        ));
    }
    Some(Snapshot {
        root: top,
        stamp: fnv(&parts),
        commit,
        newest,
        deleted,
    })
}
