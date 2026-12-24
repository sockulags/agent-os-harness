//! Some agents ask before a change and then have Harness write the file. The user's yes covers
//! that one write, so the same question does not come twice.
use super::*;

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Granted {
    session: String,
    path: PathBuf,
}

/// Whether the user saw this file in what they said yes to: its whole name, not part of another.
fn names(shown: &str, path: &Path) -> bool {
    let shown = shown.replace('\\', "/");
    let path = path.to_string_lossy().replace('\\', "/");
    let part = |c: char| c.is_alphanumeric() || "-_./".contains(c);
    !path.is_empty()
        && shown.match_indices(&path).any(|(at, _)| {
            !shown[..at].ends_with(part) && !shown[at + path.len()..].starts_with(part)
        })
}

impl RunGate {
    /// The user said yes to `shown`. Files they could not read about there still wait for them.
    pub(super) fn grant(&mut self, session: &str, paths: &[PathBuf], shown: &str) {
        for path in paths {
            let inside = path.strip_prefix(&self.config.project).unwrap_or(path);
            if names(shown, path) || names(shown, inside) {
                self.granted.push(Granted {
                    session: session.to_owned(),
                    path: real(&self.project.join(path)),
                });
            }
        }
    }

    /// Uses up the yes for one write. Harness's own files always ask.
    pub(super) fn take_grant(&mut self, session: &str, path: &Path) -> bool {
        if self.own_file(&[path.to_path_buf()]).is_some() {
            return false;
        }
        let target = real(&self.project.join(path));
        let found = self
            .granted
            .iter()
            .position(|granted| granted.session == session && granted.path == target);
        found.map(|at| self.granted.remove(at)).is_some()
    }
}
