use super::*;
use harness_core::worktree::PreparedCheckout;

#[derive(Default)]
pub(super) struct DraftCheckout {
    requested: Option<PathBuf>,
    ready: Option<PreparedCheckout>,
    working: bool,
    claimant: std::sync::Weak<()>,
    changed: Arc<tokio::sync::Notify>,
    interrupt: Option<std::sync::mpsc::Sender<()>>,
    signal: Option<std::sync::mpsc::Receiver<()>>,
}

impl Drop for DraftCheckout {
    fn drop(&mut self) {
        if let Some(copy) = self.ready.take() {
            copy.discard();
        }
    }
}

// Exactly one start can benefit from the current draft. A weak reference
// releases its claim if the future is cancelled, including during the wait.
pub(super) struct DraftClaim(Arc<()>);

impl Threads {
    pub(super) async fn wait_for_draft(&self, project: &std::path::Path) -> Option<DraftClaim> {
        let (claim, changed) = {
            let mut state = self.draft();
            if state.requested.as_deref() != Some(project) || state.claimant.upgrade().is_some() {
                return None;
            }
            let claim = DraftClaim(Arc::new(()));
            state.claimant = Arc::downgrade(&claim.0);
            if !state.working {
                return Some(claim);
            }
            if let Some(interrupt) = &state.interrupt {
                let _ = interrupt.send(());
            }
            (claim, Arc::clone(&state.changed).notified_owned())
        };
        changed.await;
        Some(claim)
    }

    #[cfg(test)]
    pub(super) fn take_draft_signal(&self) -> std::sync::mpsc::Receiver<()> {
        self.draft().signal.take().unwrap()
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

    // The worker takes the receiver before discarding its previous copy.
    // A pending receiver means a newer selection, even on an A -> B -> A move.
    pub(super) fn draft_current(&self, project: &std::path::Path) -> bool {
        let state = self.draft();
        state.requested.as_deref() == Some(project) && state.signal.is_none()
    }

    fn prepare_copy(
        &self,
        project: &std::path::Path,
        signal: std::sync::mpsc::Receiver<()>,
    ) -> Option<PreparedCheckout> {
        if !self.draft_current(project) {
            return None;
        }
        let (home, settings) = {
            let (deps, loaded) = self.refresh_settings();
            if !loaded || !deps.settings.threads.prepare_checkout {
                return None;
            }
            (deps.home.clone(), deps.settings.clone())
        };
        if !self.needs_copy(project, &[]) {
            return None;
        }
        PreparedCheckout::prepare_if_current(project, &home, &settings, &signal, || {
            self.draft_current(project)
        })
    }

    fn needs_copy(&self, project: &std::path::Path, occupied: &[PathBuf]) -> bool {
        occupied.iter().any(|path| path == project)
            || self
                .all()
                .iter()
                .any(|c| c.active() && c.directory == project)
            || self
                .held_directories(project, &self.deps())
                .is_ok_and(|paths| paths.iter().any(|path| path == project))
    }

    // At most one checkout runs. A folder change during Git replaces only the next request.
    pub(super) fn prepare_draft(&self) {
        loop {
            let (project, previous, signal) = {
                let mut state = self.draft();
                (
                    state.requested.clone(),
                    state.ready.take(),
                    state.signal.take(),
                )
            };
            if let Some(old) = previous {
                old.discard();
            }
            let copy = project
                .as_deref()
                .zip(signal)
                .and_then(|(path, signal)| self.prepare_copy(path, signal));
            let mut state = self.draft();
            if state.requested == project && state.signal.is_none() {
                state.ready = copy;
                state.interrupt = None;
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
        claim: &DraftClaim,
    ) -> Option<PreparedCheckout> {
        let copy = {
            let mut state = self.draft();
            if state.requested.as_deref() != Some(project)
                || !state.claimant.ptr_eq(&Arc::downgrade(&claim.0))
            {
                return None;
            }
            state.requested = None;
            state.ready.take()?
        };
        let enabled = {
            let (deps, loaded) = self.refresh_settings();
            loaded && deps.settings.threads.prepare_checkout
        };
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
        // Navigating away and back to the same path creates a new request.
        state.claimant = std::sync::Weak::new();
        state.requested = project;
        if state.requested.is_some() {
            let (send, receive) = std::sync::mpsc::channel();
            state.interrupt = Some(send);
            state.signal = Some(receive);
        } else {
            state.interrupt = None;
            state.signal = None;
        }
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
    at: Option<u64>,
) -> Result<String, String> {
    let project = project
        .filter(|path| !path.trim().is_empty())
        .map(PathBuf::from);
    if let Some(project) = &project
        && !project.is_dir()
    {
        return Err(format!("{} is not a folder", project.display()));
    }
    threads
        .inner()
        .begin(
            provider,
            project,
            message,
            choice,
            attachments.unwrap_or_default(),
            at,
        )
        .await
}

impl Threads {
    /// Starts a thread and its first turn, for the start page and for schedules. With `at` the
    /// first message waits in the thread until then.
    pub(super) async fn begin(
        self: &Arc<Self>,
        provider: String,
        project: Option<PathBuf>,
        message: String,
        choice: ThreadChoice,
        attachments: Vec<MediaFile>,
        at: Option<u64>,
    ) -> Result<String, String> {
        let (session, message, slot) = self
            .prepare_start(provider, project, message, choice)
            .await?;
        let _admission = self.admission.lock().await;
        let id = session.id();
        let controls = self.adopt(session).await;
        match at {
            Some(at) => self.defer_until(&id, &message, &attachments, at)?,
            None => self.run_turn_with(controls, message, attachments)?,
        }
        drop(slot);
        Ok(id)
    }

    /// Why a schedule has to wait. Two runs of one schedule never overlap.
    pub(crate) fn schedule_waits(
        &self,
        schedule: &harness_contracts::ScheduledThread,
    ) -> Option<String> {
        if let Some(project) = &schedule.in_project {
            return self.chat_waits(project, schedule.by_agent);
        }
        let run = schedule.last_run.as_ref();
        self.start_waits(run.and_then(|run| run.thread.as_deref()))
    }

    pub(super) fn start_waits(&self, previous: Option<&str>) -> Option<String> {
        if previous.is_some_and(|id| self.running(id)) {
            return Some("The previous run is still working or waits for your answer.".into());
        }
        self.occupied(None, &self.deps())
            .is_err()
            .then(|| "All thread slots are busy.".into())
    }

    pub(crate) async fn start_scheduled(
        self: &Arc<Self>,
        schedule: &harness_contracts::ScheduledThread,
    ) -> Result<String, String> {
        if let Some(project) = &schedule.in_project {
            return self.send_scheduled(project, schedule).await;
        }
        let project = schedule.project.as_ref().map(PathBuf::from);
        if let Some(project) = &project
            && !project.is_dir()
        {
            return Err(format!("{} is not a folder", project.display()));
        }
        self.begin(
            schedule.provider.clone(),
            project,
            schedule.message.clone(),
            schedule.choice.clone(),
            Vec::new(),
            None,
        )
        .await
    }
}
