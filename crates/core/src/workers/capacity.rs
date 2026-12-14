use super::*;
use std::fs::{File, TryLockError};
use std::path::Path;

// Other processes release the OS lock on exit. Local waiters also wake immediately.
static RELEASED: Notify = Notify::const_new();

pub(super) struct Slot(File);

impl Drop for Slot {
    fn drop(&mut self) {
        let _ = self.0.unlock();
        RELEASED.notify_waiters();
    }
}

fn acquire(settings: &Path) -> Result<Option<Slot>, String> {
    let global = crate::settings::load_from(settings)?;
    let limit = Workers::worker_limit(&global)?;
    let folder = settings.with_file_name("worker-slots");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    for index in 0..limit {
        let file = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(folder.join(index.to_string()))
            .map_err(|e| e.to_string())?;
        match file.try_lock() {
            Ok(()) => return Ok(Some(Slot(file))),
            Err(TryLockError::WouldBlock) => continue,
            Err(TryLockError::Error(error)) => return Err(error.to_string()),
        }
    }
    Ok(None)
}

impl Workers {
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
                && let Some(slot) = acquire(&context.global_settings)?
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separate_admissions_share_four_slots_until_drop() {
        let home = tempfile::tempdir().unwrap();
        let settings = home.path().join("settings.json");
        let mut slots: Vec<_> = (0..4)
            .map(|_| acquire(&settings).unwrap().unwrap())
            .collect();
        assert!(acquire(&settings).unwrap().is_none());
        slots.pop();
        assert!(acquire(&settings).unwrap().is_some());
        std::fs::write(&settings, r#"{"workers":{"maxParallel":1}}"#).unwrap();
        assert!(acquire(&settings).unwrap().is_none());
        drop(slots);
        assert!(acquire(&settings).unwrap().is_some());
    }
}
