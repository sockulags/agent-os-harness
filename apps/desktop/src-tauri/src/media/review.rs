use super::*;
use std::sync::Arc;

#[derive(Default)]
pub(super) struct Review {
    id: String,
    token: String,
    shown: HashSet<PathBuf>,
    proof: HashSet<PathBuf>,
}

impl Allowed {
    fn review(&self) -> std::sync::MutexGuard<'_, Review> {
        self.review
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn show_review(&self, view: &ThreadView, token: String) {
        let mut shown = HashSet::new();
        let mut stack: Vec<_> = view.items.iter().collect();
        while let Some(item) = stack.pop() {
            match item {
                ThreadItem::Agent { media, .. } => {
                    for file in media.iter().flat_map(|group| &group.files) {
                        if matches!(
                            file.kind,
                            harness_contracts::MediaKind::Image
                                | harness_contracts::MediaKind::Video
                        ) && let Ok(path) = std::fs::canonicalize(&file.path)
                        {
                            shown.insert(path);
                        }
                    }
                }
                ThreadItem::Turn { items, .. } => stack.extend(items),
                _ => {}
            }
        }
        *self.review() = Review {
            id: view.meta.id.clone(),
            token,
            shown,
            proof: HashSet::new(),
        };
    }

    fn close_review(&self, token: &str) {
        let mut current = self.review();
        if current.token == token {
            *current = Review::default();
        }
    }

    pub(super) fn review_proof(&self, id: &str, paths: &HashSet<PathBuf>) {
        let mut current = self.review();
        if current.id == id {
            current.proof.clone_from(paths);
        }
    }

    pub(super) fn review_playable(&self, path: &Path) -> Option<PathBuf> {
        let current = self.review();
        if current.token.is_empty() {
            return None;
        }
        let path = path.canonicalize().ok()?;
        (current.shown.contains(&path) || current.proof.contains(&path)).then_some(path)
    }
}

#[tauri::command(async)]
pub fn git_review_view(
    threads: State<'_, Arc<Threads>>,
    allowed: State<'_, Allowed>,
    id: String,
    token: String,
) -> Result<ThreadView, String> {
    let view =
        harness_core::session::stored_view(&threads.deps(), &id).map_err(|e| e.to_string())?;
    if view.meta.archived || view.meta.project.is_none() || token.is_empty() {
        return Err("The project is unavailable.".into());
    }
    allowed.show_review(&view, token);
    Ok(view)
}

#[tauri::command]
pub fn close_git_review(allowed: State<'_, Allowed>, token: String) {
    allowed.close_review(&token);
}

#[tauri::command(async)]
pub fn restore_attachments(
    threads: State<'_, Arc<Threads>>,
    allowed: State<'_, Allowed>,
    files: Vec<MediaFile>,
) {
    let home = threads.deps().home;
    for file in files {
        if harness_core::media::is_saved(&home, &file) && Path::new(&file.path).is_file() {
            allowed.allow(&file);
        }
    }
}

#[test]
fn closing_one_review_does_not_clear_the_chat_or_a_newer_review() {
    let root = tempfile::tempdir().unwrap();
    let video = root.path().join("local.mp4");
    std::fs::write(&video, b"proof").unwrap();
    let chat = root.path().join("chat.png");
    let allowed = Allowed::default();
    allowed.paths().insert(chat.clone());
    *allowed.review() = Review {
        id: "project".into(),
        token: "new".into(),
        ..Default::default()
    };
    let proof = MediaFile {
        path: video.canonicalize().unwrap().display().to_string(),
        kind: harness_contracts::MediaKind::Video,
        bytes: 5,
        shape: None,
    };
    allowed.allow_proof("project", std::iter::once(&proof));
    allowed.allow_proof("chat", std::iter::empty());
    allowed.close_review("old");
    assert!(allowed.playable(&proof.path).is_ok());
    allowed.close_review("new");
    assert!(allowed.playable(&proof.path).is_err());
    assert!(allowed.playable(chat.to_str().unwrap()).is_ok());
}
