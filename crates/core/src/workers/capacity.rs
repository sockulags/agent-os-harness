use super::*;
use std::fs::{File, TryLockError};
use std::path::Path;

// Other processes release the OS lock on exit. Local waiters also wake immediately.
static RELEASED: Notify = Notify::const_new();

pub(super) struct Slot {
    global: File,
    project: File,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let _ = self.project.unlock();
        let _ = self.global.unlock();
        RELEASED.notify_waiters();
    }
}

fn open(path: &Path) -> Result<File, String> {
    File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)
        .map_err(|e| e.to_string())
}

// Count occupied slots above the new ceiling too when a setting was lowered.
fn reserve(folder: &Path, limit: usize) -> Result<Option<File>, String> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let mut occupied = 0;
    let mut free = None;
    for entry in std::fs::read_dir(folder).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry
            .file_name()
            .to_string_lossy()
            .parse::<usize>()
            .is_err()
        {
            continue;
        }
        let file = open(&entry.path())?;
        match file.try_lock() {
            Ok(()) => {
                if free.is_none() {
                    free = Some(file);
                }
            }
            Err(TryLockError::WouldBlock) => occupied += 1,
            Err(TryLockError::Error(error)) => return Err(error.to_string()),
        }
    }
    if occupied >= limit {
        return Ok(None);
    }
    if let Some(file) = free {
        return Ok(Some(file));
    }
    let file = open(&folder.join(occupied.to_string()))?;
    file.try_lock().map_err(|e| e.to_string())?;
    Ok(Some(file))
}

fn acquire(settings: &Path, project: &Path, project_limit: usize) -> Result<Option<Slot>, String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut key = DefaultHasher::new();
    real(&worktree::origin_project(project)).hash(&mut key);
    let folder = settings.with_file_name("worker-slots");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let guard = open(&folder.join("admission"))?;
    guard.lock().map_err(|e| e.to_string())?;
    let limit = Workers::worker_limit(&crate::settings::load_from(settings)?)?;
    let Some(global) = reserve(&folder, limit)? else {
        return Ok(None);
    };
    let local = folder.join(format!("project-{:x}", key.finish()));
    Ok(reserve(&local, project_limit)?.map(|project| Slot { global, project }))
}

impl Workers {
    /// Wake all local queues. Each must still acquire the global and project slots.
    pub fn capacity_changed() {
        RELEASED.notify_waiters();
    }

    pub(super) async fn admit(
        &self,
        id: &str,
        role: Role,
    ) -> Result<crate::settings::WorkerSettings, String> {
        let _turn = self.0.admission.lock().await;
        let context = &self.0.context;
        loop {
            let changed = self.0.changed.notified();
            let released = RELEASED.notified();
            tokio::pin!(changed, released);
            changed.as_mut().enable();
            released.as_mut().enable();
            let current =
                crate::settings::worker_settings(&context.global_settings, &context.project, role)?;
            let limit = Self::worker_limit(&current.settings)?;
            let occupied = self
                .table()
                .values()
                .filter(|entry| entry.slot.is_some())
                .count();
            if occupied < limit
                && let Some(slot) = acquire(&context.global_settings, &context.project, limit)?
            {
                let mut table = self.table();
                let entry = table
                    .get_mut(id)
                    .ok_or_else(|| format!("no worker {id} in this run"))?;
                entry.slot = Some(slot);
                return Ok(current);
            }
            let wait = Duration::from_secs(current.settings.workers.wait_seconds.max(1));
            tokio::select! {
                () = changed => {},
                () = released => {},
                () = tokio::time::sleep(wait) => {},
            }
        }
    }
}

impl super::Workers {
    pub(super) fn worker_limit(settings: &harness_contracts::Settings) -> Result<usize, String> {
        let limit = settings.workers.max_parallel as usize;
        if limit == 0 {
            return Err("workers.maxParallel is zero.".into());
        }
        Ok(limit)
    }

    pub(crate) fn effective_settings(&self) -> Result<harness_contracts::Settings, String> {
        let context = &self.0.context;
        crate::settings::load_for_project(&context.global_settings, Some(&context.project))
    }

    pub(super) fn check_current_policy(&self, provider: &str) -> Result<(), String> {
        crate::settings::check_provider(&self.effective_settings()?, provider)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separate_admissions_share_four_slots_until_drop() {
        let home = tempfile::tempdir().unwrap();
        let settings = home.path().join("settings.json");
        let mut slots: Vec<_> = (0..4)
            .map(|_| acquire(&settings, home.path(), 4).unwrap().unwrap())
            .collect();
        assert!(acquire(&settings, home.path(), 4).unwrap().is_none());
        slots.remove(0);
        assert!(acquire(&settings, home.path(), 4).unwrap().is_some());
        std::fs::write(&settings, r#"{"workers":{"maxParallel":1}}"#).unwrap();
        assert!(acquire(&settings, home.path(), 4).unwrap().is_none());
        drop(slots);
        assert!(acquire(&settings, home.path(), 4).unwrap().is_some());
    }

    #[test]
    fn separate_pools_in_one_project_share_the_lower_limit() {
        let home = tempfile::tempdir().unwrap();
        let settings = home.path().join("settings.json");
        let project = home.path().join("project");
        let slot = acquire(&settings, &project, 1).unwrap().unwrap();
        assert!(acquire(&settings, &project, 1).unwrap().is_none());
        assert!(acquire(&settings, home.path(), 1).unwrap().is_some());
        drop(slot);
        assert!(acquire(&settings, &project, 1).unwrap().is_some());
    }
}
