use super::thread_root;
use std::path::{Path, PathBuf};

/// The project a thread's separate worktree came from, in the platform's own path form.
/// The sidebar asks for every thread, so this reads the worktree's link file and starts no Git.
pub fn thread_origin(project: &Path) -> Option<PathBuf> {
    let root = thread_root(project)?;
    let link = std::fs::read_to_string(root.join(".git")).ok()?;
    let entry = Path::new(link.trim_end().strip_prefix("gitdir: ")?);
    let entries = entry.parent().filter(|dir| dir.ends_with("worktrees"))?;
    let git = entries.parent().filter(|dir| dir.ends_with(".git"))?;
    let origin = git.parent()?.join(project.strip_prefix(root).ok()?);
    (origin.is_absolute() && origin.is_dir()).then(|| origin.components().collect())
}
