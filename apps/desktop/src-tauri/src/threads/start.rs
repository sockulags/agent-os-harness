use super::*;
use harness_core::worktree::PreparedCheckout;

#[derive(Default)]
pub(super) struct DraftCheckout {
    requested: Option<PathBuf>,
    ready: Option<PreparedCheckout>,
    working: bool,
    changed: Arc<tokio::sync::Notify>,
}

impl Drop for DraftCheckout {
    fn drop(&mut self) {
        if let Some(copy) = self.ready.take() {
            copy.discard();
        }
    }
}

impl Threads {
    pub(super) async fn wait_for_draft(&self, project: &std::path::Path) {
        let changed = {
            let state = self.draft();
            if !state.working || state.requested.as_deref() != Some(project) {
                return;
            }
            Arc::clone(&state.changed).notified_owned()
        };
        changed.await;
    }

    #[cfg(test)]
    pub(super) fn ready_path(&self) -> Option<PathBuf> {
        self.draft()
            .ready
            .as_ref()
            .map(|copy| copy.path().to_owned())
    }

    fn draft(&self) -> std::sync::MutexGuard<'_, DraftCheckout> {
        self.draft_checkout
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn prepare_copy(&self, project: &std::path::Path) -> Option<PreparedCheckout> {
        let deps = self.deps();
        let settings = harness_core::settings::load_from(&deps.home.join("settings.json")).ok()?;
        if !settings.threads.prepare_checkout || !self.needs_copy(project, &[]) {
            return None;
        }
        PreparedCheckout::prepare(project, &deps.home, &settings.threads)
    }

    fn needs_copy(&self, project: &std::path::Path, occupied: &[PathBuf]) -> bool {
        occupied.iter().any(|path| path == project)
            || self
                .all()
                .iter()
                .any(|c| c.active() && c.directory == project)
            || self
                .held_directories(project)
                .is_ok_and(|paths| paths.iter().any(|path| path == project))
    }

    // At most one checkout runs. A folder change during Git replaces only the next request.
    pub(super) fn prepare_draft(&self) {
        loop {
            let (project, previous) = {
                let mut state = self.draft();
                (state.requested.clone(), state.ready.take())
            };
            if let Some(old) = previous {
                old.discard();
            }
            let copy = project.as_deref().and_then(|path| self.prepare_copy(path));
            let mut state = self.draft();
            if state.requested == project {
                state.ready = copy;
                state.working = false;
                state.changed.notify_waiters();
                return;
            }
            drop(state);
            if let Some(old) = copy {
                old.discard();
            }
        }
    }

    pub(super) fn take_draft(
        &self,
        project: &std::path::Path,
        occupied: &[PathBuf],
    ) -> Option<PreparedCheckout> {
        let copy = {
            let mut state = self.draft();
            if state.requested.as_deref() != Some(project) {
                return None;
            }
            state.requested = None;
            state.ready.take()?
        };
        let enabled = harness_core::settings::load_from(&self.deps().home.join("settings.json"))
            .is_ok_and(|settings| settings.threads.prepare_checkout);
        if enabled && copy.source() == project && self.needs_copy(project, occupied) {
            return Some(copy);
        }
        copy.discard();
        None
    }

    pub(super) fn request_draft(&self, project: Option<PathBuf>) -> bool {
        let mut state = self.draft();
        if state.requested == project {
            return false;
        }
        state.requested = project;
        state.changed.notify_waiters();
        !std::mem::replace(&mut state.working, true)
    }
}

#[tauri::command]
pub fn prepare_checkout(threads: Shared<'_>, project: Option<String>) {
    if threads.request_draft(project.map(PathBuf::from)) {
        let owner = Arc::clone(threads.inner());
        tauri::async_runtime::spawn_blocking(move || owner.prepare_draft());
    }
}

#[tauri::command]
pub async fn start_thread(
    threads: Shared<'_>,
    provider: String,
    project: Option<String>,
    message: String,
    choice: ThreadChoice,
    attachments: Option<Vec<MediaFile>>,
) -> Result<String, String> {
    let night = night::request(&message)?;
    let project = project
        .filter(|path| !path.trim().is_empty())
        .map(PathBuf::from);
    if let Some(project) = &project
        && !project.is_dir()
    {
        return Err(format!("{} is not a folder", project.display()));
    }
    let (session, message, slot) = threads
        .inner()
        .prepare_start(provider, project, message, choice)
        .await?;
    let _admission = threads.admission.lock().await;
    let id = session.id();
    let controls = threads.adopt(session).await;
    threads.run_turn_with(controls, message, attachments.unwrap_or_default(), night);
    drop(slot);
    Ok(id)
}
