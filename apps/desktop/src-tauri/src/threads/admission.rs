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
    }
}

impl Threads {
    pub(super) async fn reserve_start(
        self: &Arc<Self>,
        project: Option<PathBuf>,
    ) -> Result<Slot, String> {
        let _admission = self.admission.lock().await;
        let occupied = self.occupied(None, &self.deps())?.unwrap_or_default();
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
        let t = std::time::Instant::now();
        let mut slot = self.reserve_start(project).await?;
        let t = harness_core::phase("adm.reserve", t);
        if let Some(project) = slot.directory.as_deref() {
            self.wait_for_draft(project).await;
        }
        let t = harness_core::phase("adm.wait_draft", t);
        tokio::task::spawn_blocking(move || {
            let t = harness_core::phase("adm.spawn_blocking", t);
            let owner = &slot.owner;
            let occupied = std::mem::take(&mut slot.occupied);
            if let Some(source) = slot.directory.as_deref()
                && let Some(copy) = owner.take_draft(source, &occupied)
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
            let project = owner.checkout(
                &owner.deps(),
                slot.directory.as_ref().clone(),
                occupied,
                true,
            )?;
            let t = harness_core::phase("adm.checkout", t);
            let mut session = ThreadSession::after_checkout(
                owner.deps(),
                &provider,
                slot.directory.as_deref(),
                project,
                &message,
                choice,
            )
            .map_err(|error| error.to_string())?;
            let t = harness_core::phase("adm.session", t);
            session.own_thread().map_err(|error| error.to_string())?;
            harness_core::phase("adm.own", t);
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
        let session = ThreadSession::open_owned(self.deps(), id).map_err(|e| e.to_string())?;
        Ok(self.adopt(session).await)
    }

    pub(super) fn admit_existing(&self, id: &str) -> Result<(), String> {
        let project = self
            .deps()
            .store()
            .meta(id)
            .map_err(|e| e.to_string())?
            .project;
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
        let Some(directories) = self.occupied(id, &deps)? else {
            return Ok(project);
        };
        self.checkout(&deps, project, directories, id.is_none())
    }

    fn occupied(
        &self,
        id: Option<&str>,
        deps: &SessionDeps,
    ) -> Result<Option<Vec<PathBuf>>, String> {
        let active = self
            .all()
            .into_iter()
            .filter(|c| c.active())
            .collect::<Vec<_>>();
        if active.iter().any(|c| Some(c.id.as_str()) == id) {
            return Ok(None);
        }
        let limit = deps.settings.threads.max_parallel.max(1);
        let preparing = self
            .preparing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if active.len() + preparing.len() >= limit as usize {
            return Err(format!(
                "All {limit} thread slots are busy. Wait for one to finish or increase threads.maxParallel."
            ));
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
    ) -> Result<Option<PathBuf>, String> {
        let Some(project) = project else {
            return Ok(None);
        };
        // A thread waiting for Lucas, or paused while he edits, still owns its checkout,
        // so a new thread gets its own copy. Reopening keeps the earlier rule, because two
        // older threads may already share one folder.
        let t = std::time::Instant::now();
        if new_thread && !directories.contains(&project) {
            directories.extend(self.held_directories(&project)?);
        }
        harness_core::phase("adm.held", t);
        let occupied = directories.iter().map(PathBuf::as_path).collect::<Vec<_>>();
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
            concurrent,
            std::thread::available_parallelism().map_or(1, usize::from),
        );
        harness_core::worktree::thread_directory_with_settings(
            &project, &occupied, &deps.home, new_thread, &settings,
        )
        .map(Some)
    }

    pub(super) fn held_directories(
        &self,
        project: &std::path::Path,
    ) -> Result<Vec<PathBuf>, String> {
        let store = self.deps().store();
        let mut held = std::collections::HashSet::new();
        rows::visit_rows(
            self,
            |meta| !meta.archived && meta.project.is_some(),
            |row| {
                let Some(path) = row.meta.project.map(PathBuf::from) else {
                    return true;
                };
                if !held.contains(&path)
                    && (row.status != ThreadStatus::Done
                        || store
                            .run_state(&row.meta.id)
                            .ok()
                            .flatten()
                            .is_some_and(|run| run.user_paused == Some(true)))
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

fn checkout_workers(configured: u32, concurrent: usize, cores: usize) -> u32 {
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
    assert_eq!(checkout_workers(0, 3, 2), 0);
    assert_eq!(checkout_workers(0, 3, 4), 0);
    assert_eq!(checkout_workers(0, 3, 16), 5);
    assert_eq!(checkout_workers(0, 1, 16), 0);
    #[cfg(windows)]
    assert_eq!(
        checkout_workers(
            harness_contracts::ThreadsSettings::default().checkout_workers,
            3,
            4
        ),
        12
    );
    assert_eq!(checkout_workers(1, 3, 4), 1);
    assert_eq!(checkout_workers(8, 3, 4), 8);
}
