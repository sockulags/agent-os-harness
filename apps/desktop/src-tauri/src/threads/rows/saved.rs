//! The rows of threads at rest, kept between runs so a start need not read every ledger.
//!
//! The file only repeats what the ledgers and metadata say. Harness reads the ledgers instead
//! when it is missing, damaged or made by another build, and it can be deleted at any time.
use super::*;
use harness_core::ledger::LedgerMark;
use harness_core::worktree::thread_origin;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};
use tauri::Manager;

pub(in crate::threads) const FILE: &str = "thread-rows.json";

/// Rows change at every end of a turn. A crash costs reading the ledgers changed since.
const EVERY: Duration = Duration::from_secs(60);

#[derive(Serialize, Deserialize)]
struct Saved {
    made_by: String,
    rows: Vec<SavedRow>,
}

/// A row as its ledger alone gives it, and what must still hold for it to be used.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct SavedRow {
    ledger: LedgerMark,
    end: u64,
    plan_revision: u64,
    row: ThreadRow,
}

pub struct SavedRows {
    path: PathBuf,
    changed: AtomicBool,
    /// Held from collecting the rows until they are on disk, so an older set never lands last.
    written: Mutex<Option<Instant>>,
}

/// This build of Harness. Another one may read a ledger differently, also under the same
/// version number while Harness is being developed.
fn made_by() -> &'static str {
    static BUILD: OnceLock<String> = OnceLock::new();
    BUILD.get_or_init(|| {
        let program = std::env::current_exe().and_then(std::fs::metadata).ok();
        let stamp = program.map(|data| (data.len(), data.modified().ok()));
        format!("{} {stamp:?}", env!("CARGO_PKG_VERSION"))
    })
}

impl SavedRows {
    pub(in crate::threads) fn new(home: &Path) -> Self {
        Self {
            path: home.join(FILE),
            changed: AtomicBool::new(false),
            written: Mutex::new(None),
        }
    }

    pub(in crate::threads) fn changed(&self) {
        self.changed.store(true, Ordering::Release);
    }

    // Windows can deny a replacement while another instance has the destination open.
    // Lock a stable sibling, since replacing the cache changes its file identity.
    #[cfg(windows)]
    fn access(&self) -> std::io::Result<std::fs::File> {
        let file = std::fs::File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.path.with_extension("lock"))?;
        let start = Instant::now();
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(file),
                Err(std::fs::TryLockError::WouldBlock)
                    if start.elapsed() < Duration::from_millis(100) =>
                {
                    std::thread::sleep(Duration::from_millis(1));
                }
                Err(error) => return Err(error.into()),
            }
        }
    }

    pub(super) fn load(&self) -> HashMap<String, SavedRow> {
        // Fixed now, before an update can replace the program.
        let build = made_by();
        let bytes = {
            #[cfg(windows)]
            let Ok(_guard) = self.access() else {
                return HashMap::new();
            };
            std::fs::read(&self.path)
        };
        bytes
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok())
            .filter(|saved| saved.made_by == build)
            .into_iter()
            .flat_map(|saved| saved.rows)
            .map(|saved| (saved.row.meta.id.clone(), saved))
            .collect()
    }

    fn writing(&self) -> MutexGuard<'_, Option<Instant>> {
        self.written.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn write(&self, rows: Vec<SavedRow>) {
        let saved = Saved {
            made_by: made_by().to_owned(),
            rows,
        };
        let written = serde_json::to_vec(&saved)
            .map_err(std::io::Error::from)
            .and_then(|bytes| {
                #[cfg(windows)]
                let _guard = self.access()?;
                harness_core::atomic::replace(&self.path, &bytes, false)
            });
        if let Err(error) = written {
            harness_core::log::note(format!("Could not save the thread list: {error}"));
            self.changed();
        }
    }
}

impl Rows {
    /// The row from the last run, if its ledger and metadata still say the same.
    pub(super) fn restore(
        &mut self,
        store: &ThreadStore,
        meta: &ThreadMeta,
        key: RowKey,
    ) -> Option<Entry> {
        let saved = self.saved.as_mut()?.remove(&meta.id)?;
        let mut row = saved.row;
        let same = !key.running
            && key.ledger.modified.is_some()
            && key.ledger == saved.ledger
            && key.plan_revision == saved.plan_revision
            && meta.done_through == row.meta.done_through
            && meta.created_at == row.meta.created_at
            && store
                .ledger_end(&meta.id, key.ledger.length)
                .is_ok_and(|end| end == saved.end);
        if !same {
            return None;
        }
        row.origin = meta
            .project
            .as_deref()
            .and_then(|path| thread_origin(path.as_ref()))
            .map(|path| path.display().to_string());
        row.meta = meta.clone();
        Some(Entry::new(key, row, Some(saved.end)))
    }

    fn to_save(&self) -> Vec<SavedRow> {
        self.entries
            .values()
            .filter(|entry| !entry.key.running && entry.key.ledger.modified.is_some())
            .filter_map(|entry| {
                let mut row = entry.row.clone();
                row.status = entry.status;
                row.last_message_at = entry.last_message_at.clone();
                Some(SavedRow {
                    ledger: entry.key.ledger,
                    end: entry.end?,
                    plan_revision: entry.key.plan_revision,
                    row,
                })
            })
            .collect()
    }
}

fn rows(threads: &Threads) -> MutexGuard<'_, Rows> {
    threads.rows.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Writes the rows if they changed. The list waits only while they are copied.
pub(in crate::threads) fn save(threads: &Threads) {
    let file = &threads.saved_rows;
    let mut written = file.writing();
    let saved = {
        let rows = rows(threads);
        if !rows.complete || !file.changed.swap(false, Ordering::AcqRel) {
            return;
        }
        rows.to_save()
    };
    file.write(saved);
    *written = Some(Instant::now());
}

/// After a list was read: saves beside it, at most once in a while.
pub(in crate::threads) fn save_if_due(threads: &Arc<Threads>) {
    let file = &threads.saved_rows;
    let due = file.changed.load(Ordering::Acquire)
        && file
            .written
            .try_lock()
            .is_ok_and(|at| at.is_none_or(|at| at.elapsed() >= EVERY));
    if due {
        let threads = Arc::clone(threads);
        tauri::async_runtime::spawn_blocking(move || save(&threads));
    }
}

pub fn save_at_exit(app: &tauri::AppHandle) {
    if let Some(threads) = app.try_state::<Arc<Threads>>() {
        save(&threads);
    }
}

/// A deleted thread leaves the file at once.
pub(in crate::threads) fn forget(threads: &Threads, id: &str) {
    let listed = {
        let mut rows = rows(threads);
        rows.entries.remove(id);
        rows.running.remove(id);
        threads.saved_rows.changed();
        rows.complete
    };
    if listed {
        save(threads);
    }
    if !listed || threads.saved_rows.changed.load(Ordering::Acquire) {
        // A failed replacement must not keep a deleted thread on disk.
        let _writing = threads.saved_rows.writing();
        #[cfg(windows)]
        let _guard = threads.saved_rows.access();
        let _ = std::fs::remove_file(&threads.saved_rows.path);
    }
}
