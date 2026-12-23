use super::*;

// The reservation travels with the blocking job, even if its caller is cancelled.
pub(super) struct Slot {
    owner: Arc<Threads>,
    directory: Arc<Option<PathBuf>>,
    occupied: Vec<PathBuf>,
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.owner
            .preparing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .retain(|path| !Arc::ptr_eq(path, &self.directory));
        self.owner.deferred.wake();
    }
}

impl Threads {
    /// The shared deps with the settings as the file says now, since a thread or the user may
    /// have changed them (spec 52). A file that does not load leaves the last good settings.
    pub(crate) fn deps(&self) -> SessionDeps {
        self.refresh_settings().0.clone()
    }

    // Keep ordinary calls on their last good settings after a read failure.
    // Speculative work requires a successful read. Release the guard before
    // querying sessions or waiting on any other lock.
    pub(super) fn refresh_settings(&self) -> (std::sync::MutexGuard<'_, SessionDeps>, bool) {
        let mut deps = self
            .deps
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let loaded = self
            .settings_reader
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .load(&deps.home.join("settings.json"));
        let valid = loaded.is_ok();
        if let Ok(settings) = loaded
            && settings != deps.settings
        {
            harness_core::settings::keep(&deps.home, &settings);
            deps.settings = settings;
        }
        (deps, valid)
    }

    pub(super) async fn reserve_start(
        self: &Arc<Self>,
        project: Option<PathBuf>,
    ) -> Result<Slot, String> {
        let _admission = self.admission.lock().await;
        // Admission needs one number. Avoid cloning every provider, skill
        // setting and capability matrix under the global admission lock.
        let limit = self.refresh_settings().0.settings.threads.max_parallel;
        let occupied = self
            .occupied_at_limit(None, limit)
            .map_err(full)?
            .unwrap_or_default();
        let directory = Arc::new(project);
        self.preparing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(Arc::clone(&directory));
        Ok(Slot {
            owner: Arc::clone(self),
            directory,
            occupied,
        })
    }

    pub(super) async fn prepare_start(
        self: &Arc<Self>,
        provider: String,
        project: Option<PathBuf>,
        message: String,
        choice: ThreadChoice,
    ) -> Result<(ThreadSession, String, Slot), String> {
        let mut slot = self.reserve_start(project).await?;
        let claim = match slot.directory.as_deref() {
            Some(project) => self.wait_for_draft(project).await,
            None => None,
        };
        tokio::task::spawn_blocking(move || {
            let owner = &slot.owner;
            let occupied = std::mem::take(&mut slot.occupied);
            if let Some(claim) = claim
                && let Some(source) = slot.directory.as_deref()
                && let Some(copy) = owner.take_draft(source, &occupied, &claim)
                && let Some(mut session) = ThreadSession::from_prepared(
                    owner.deps(),
                    &provider,
                    copy,
                    &message,
                    choice.clone(),
                )
                .map_err(|error| error.to_string())?
            {
                session.own_thread().map_err(|error| error.to_string())?;
                return Ok((session, message, slot));
            }
            let deps = owner.deps();
            deps.preflight_main_agent(&provider)
                .map_err(|error| error.to_string())?;
            let project = owner.checkout(
                &deps,
                slot.directory.as_ref().clone(),
                occupied,
                true,
                Some(&provider),
            )?;
            let mut session = ThreadSession::after_checkout(
                owner.deps(),
                &provider,
                slot.directory.as_deref(),
                project,
                &message,
                choice,
            )
            .map_err(|error| error.to_string())?;
            session.own_thread().map_err(|error| error.to_string())?;
            Ok((session, message, slot))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    pub(super) fn check_hold(&self, id: &str) -> Result<(), String> {
        let open = self.controls(id).map(|c| c.hub.on_hold());
        let held = match open {
            Some(value) => value,
            None => self
                .deps()
                .store()
                .run_state(id)
                .map_err(|error| error.to_string())?
                .is_some_and(|run| run.user_paused == Some(true)),
        };
        if held {
            return Err("Resume this thread before continuing.".into());
        }
        Ok(())
    }

    pub(super) async fn activate(&self, id: &str) -> Result<Arc<Controls>, String> {
        if let Some(active) = self.controls(id) {
            if !active.busy() {
                let mut guard = active.session.lock().await;
                guard
                    .as_mut()
                    .ok_or("Thread changed.")?
                    .own_thread()
                    .map_err(|error| error.to_string())?;
            }
            return Ok(active);
        }
        self.project_here(id)?;
        let session = ThreadSession::open_owned(self.deps(), id).map_err(|e| e.to_string())?;
        Ok(self.adopt(session).await)
    }

    /// A thread from another computer, or one whose folder was moved, can only be read.
    fn project_here(&self, id: &str) -> Result<Option<String>, String> {
        let project = self
            .deps()
            .store()
            .meta(id)
            .map_err(|e| e.to_string())?
            .project;
        match project {
            Some(path) if !std::path::Path::new(&path).is_dir() => Err(format!(
                "This thread's folder is not on this computer: {path}. You can read the thread. To continue it, put the project back there."
            )),
            project => Ok(project),
        }
    }

    pub(super) fn admit_existing(&self, id: &str) -> Result<(), String> {
        let project = self.project_here(id)?;
        self.admit(Some(id), project.map(PathBuf::from)).map(|_| ())
    }
}

impl Threads {
    pub(super) fn admit(
        &self,
        id: Option<&str>,
        project: Option<PathBuf>,
    ) -> Result<Option<PathBuf>, String> {
        let deps = self.deps();
        let Some(directories) = self.occupied(id, &deps).map_err(full)? else {
            return Ok(project);
        };
        self.checkout(&deps, project, directories, id.is_none(), None)
    }

    pub(super) fn occupied(
        &self,
        id: Option<&str>,
        deps: &SessionDeps,
    ) -> Result<Option<Vec<PathBuf>>, u32> {
        self.occupied_at_limit(id, deps.settings.threads.max_parallel)
    }

    fn occupied_at_limit(&self, id: Option<&str>, limit: u32) -> Result<Option<Vec<PathBuf>>, u32> {
        let active = self
            .all()
            .into_iter()
            .filter(|c| c.active())
            .collect::<Vec<_>>();
        if active.iter().any(|c| Some(c.id.as_str()) == id) {
            return Ok(None);
        }
        let limit = limit.max(1);
        let preparing = self
            .preparing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if active.len() + preparing.len() >= limit as usize {
            return Err(limit);
        }
        let directories = active
            .iter()
            .map(|c| c.directory.clone())
            .chain(preparing.iter().filter_map(|path| path.as_ref().clone()))
            .collect::<Vec<_>>();
        Ok(Some(directories))
    }

    fn checkout(
        &self,
        deps: &SessionDeps,
        project: Option<PathBuf>,
        mut directories: Vec<PathBuf>,
        new_thread: bool,
        provider: Option<&str>,
    ) -> Result<Option<PathBuf>, String> {
        let Some(project) = project else {
            return Ok(None);
        };
        // A thread waiting for the user or paused for edits still owns its checkout,
        // so a new thread gets its own copy. Reopening keeps the earlier rule, because two
        // older threads may already share one folder.
        if new_thread && !directories.contains(&project) {
            directories.extend(self.held_directories(&project, deps)?);
        }
        let occupied = directories.iter().map(PathBuf::as_path).collect::<Vec<_>>();
        harness_core::worktree::thread_directory_for_session(
            &project,
            &occupied,
            &deps.home,
            new_thread,
            provider.map(|name| (name, &deps.settings.gate)),
            || {
                let concurrent = self
                    .preparing
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .iter()
                    .filter(|path| path.is_some())
                    .count();
                let mut settings = deps.settings.threads.clone();
                settings.checkout_workers = checkout_workers(
                    settings.checkout_workers,
                    checkout_override(
                        settings.concurrent_checkout_workers,
                        cfg!(windows)
                            && settings.checkout_workers
                                == harness_contracts::ThreadsSettings::default().checkout_workers,
                    ),
                    concurrent,
                    std::thread::available_parallelism().map_or(1, usize::from),
                );
                settings
            },
        )
        .map(Some)
    }

    pub(super) fn held_directories(
        &self,
        project: &std::path::Path,
        deps: &SessionDeps,
    ) -> Result<Vec<PathBuf>, String> {
        let mut held = std::collections::HashSet::new();
        rows::visit_rows(
            self,
            deps,
            project,
            |meta| !meta.archived && meta.project.is_some(),
            |row| {
                let Some(path) = row.meta.project.as_ref().map(PathBuf::from) else {
                    return true;
                };
                if !held.contains(&path)
                    && !matches!(row.status, ThreadStatus::Idle | ThreadStatus::Done)
                    && path.is_dir()
                {
                    held.insert(path);
                }
                !held.contains(project)
            },
        )?;
        if held.contains(project) {
            return Ok(vec![project.to_owned()]);
        }
        Ok(held.into_iter().collect())
    }
}

fn full(limit: u32) -> String {
    format!(
        "All {limit} thread slots are busy. Wait for one to finish or increase threads.maxParallel."
    )
}

fn checkout_override(configured: Option<u32>, automatic: bool) -> Option<u32> {
    configured.or(automatic.then_some(1))
}

#[test]
fn automatic_launch_limits_only_overlapping_checkouts() {
    let light = checkout_override(None, true);
    assert_eq!(checkout_workers(12, light, 1, 4), 12);
    assert_eq!(checkout_workers(12, light, 2, 4), 1);
    assert_eq!(checkout_override(Some(4), true), Some(4));
    assert_eq!(checkout_override(Some(0), true), Some(0));
    assert_eq!(checkout_override(None, false), None);
}

fn checkout_workers(
    configured: u32,
    override_workers: Option<u32>,
    concurrent: usize,
    cores: usize,
) -> u32 {
    // Only new reservations see a change. Never restart an in-flight checkout.
    let configured = if concurrent > 1 {
        override_workers.unwrap_or(configured)
    } else {
        configured
    };
    if configured != 0 || concurrent <= 1 {
        return configured;
    }
    // Dividing a small host can turn every checkout into serial I/O.
    // Keep Git's automatic mode when a share cannot run in parallel.
    let share = cores / concurrent;
    if share > 1 { share as u32 } else { 0 }
}

#[test]
fn automatic_checkout_keeps_parallel_io_on_small_hosts() {
    assert_eq!(checkout_workers(0, None, 3, 2), 0);
    assert_eq!(checkout_workers(0, None, 3, 4), 0);
    assert_eq!(checkout_workers(0, None, 3, 16), 5);
    assert_eq!(checkout_workers(0, None, 1, 16), 0);
    #[cfg(windows)]
    assert_eq!(
        checkout_workers(
            harness_contracts::ThreadsSettings::default().checkout_workers,
            None,
            3,
            4
        ),
        12
    );
    assert_eq!(checkout_workers(1, None, 3, 4), 1);
    assert_eq!(checkout_workers(8, None, 3, 4), 8);
}

#[test]
fn concurrent_workers_apply_only_to_overlapping_folder_starts() {
    for count in [0, 1] {
        assert_eq!(checkout_workers(12, Some(1), count, 4), 12);
    }
    for count in [2, 3] {
        assert_eq!(checkout_workers(12, Some(1), count, 4), 1);
        assert_eq!(checkout_workers(12, None, count, 4), 12);
    }
    assert_eq!(checkout_workers(12, Some(0), 3, 16), 5);
    assert_eq!(checkout_workers(0, Some(2), 3, 16), 2);
}
