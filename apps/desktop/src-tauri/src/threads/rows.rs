use super::{RowKey, ThreadMeta, ThreadRow, Threads, sidebar};
use harness_contracts::ThreadStatus;
use harness_core::ledger::{Followed, ThreadStore};
use std::collections::{HashMap, VecDeque};

pub(crate) mod saved;
pub mod search;

impl RowKey {
    pub(super) fn read(
        threads: &Threads,
        store: &ThreadStore,
        id: &str,
    ) -> Result<(Self, Option<String>), String> {
        let running = threads.running(id);
        let (plan_revision, paused) = if let Some(controls) = threads.controls(id) {
            (controls.hub.plan_revision(), controls.hub.on_hold())
        } else {
            store
                .run_state(id)
                .map_err(|error| error.to_string())?
                .map_or((0, false), |run| {
                    (run.plan_revision, run.user_paused == Some(true))
                })
        };
        let (sent, pending) = threads.queued.summary(id);
        let idle = if running {
            None
        } else if paused {
            Some(ThreadStatus::Paused)
        } else if threads.deferred.contains(id) {
            Some(ThreadStatus::Queued)
        } else if pending {
            Some(ThreadStatus::Stuck)
        } else {
            None
        };
        Ok((
            Self {
                ledger: store.ledger_mark(id).unwrap_or_default(),
                running,
                plan_revision,
                idle,
                done_through: None,
            },
            sent,
        ))
    }

    pub(super) fn apply(&self, row: &mut ThreadRow) {
        if let Some(status) = self.idle
            && row.status != ThreadStatus::Waiting
        {
            row.status = status;
        }
    }
}

struct Entry {
    key: RowKey,
    row: ThreadRow,
    /// What the ledger alone says, before the queue and the run's state.
    status: ThreadStatus,
    last_message_at: Option<String>,
    /// The end of the ledger the row was read from. None for a row that must not be saved.
    end: Option<u64>,
}

impl Entry {
    fn new(key: RowKey, row: ThreadRow, end: Option<u64>) -> Self {
        Self {
            key,
            status: row.status,
            last_message_at: row.last_message_at.clone(),
            row,
            end,
        }
    }

    /// Puts what the ledger does not say on top of what it does.
    fn refresh(&mut self, sent: Option<String>, fold_before: &str) {
        self.row.status = self.status;
        self.key.apply(&mut self.row);
        // A message can enter the queue without a new ledger entry. Use its original
        // submit time even after the lead picks it up in a later batch.
        self.row.last_message_at = sent.or_else(|| self.last_message_at.clone());
        self.row.fold(fold_before);
    }
}

#[derive(Default)]
pub(super) struct Rows {
    entries: HashMap<String, Entry>,
    listed: Option<harness_core::thread_list::Listed>,
    complete: bool,
    /// Rows from the last run that no thread has claimed yet. None until the first list.
    saved: Option<HashMap<String, saved::SavedRow>>,
    // Try the last owner of each recent folder first. Never cache absence
    // or a decision to reuse a checkout.
    recent: VecDeque<(std::path::PathBuf, String)>,
    /// What each running thread's row needs of its ledger, so an event reads only its own line.
    /// Every other thread is read whole when it changes and keeps nothing here.
    running: HashMap<String, Followed>,
    #[cfg(test)]
    pub(super) replays: usize,
    #[cfg(test)]
    pub(super) scans: usize,
}

impl Rows {
    #[cfg(test)]
    pub(super) fn keep_latest_hint(&mut self) {
        self.recent.truncate(1);
    }

    #[cfg(test)]
    pub(super) fn followed(&self) -> usize {
        self.running.len()
    }

    /// Every row, archived ones too, in a fixed order.
    #[cfg(test)]
    pub(super) fn all(&self) -> Vec<ThreadRow> {
        let mut rows: Vec<_> = self.entries.values().map(|e| e.row.clone()).collect();
        rows.sort_by(|a, b| a.meta.id.cmp(&b.meta.id));
        rows
    }

    #[cfg(test)]
    pub(super) fn ignore_saved(&mut self) {
        self.saved = Some(HashMap::new());
    }

    fn take_owner(&mut self, project: &std::path::Path) -> Option<(std::path::PathBuf, String)> {
        let index = self.recent.iter().position(|(path, _)| path == project)?;
        self.recent.remove(index)
    }

    fn read(
        &mut self,
        store: &ThreadStore,
        meta: ThreadMeta,
        key: &RowKey,
        fold_before: &str,
    ) -> (ThreadRow, Option<u64>) {
        let id = meta.id.clone();
        #[cfg(test)]
        {
            self.replays += usize::from(!key.running || !self.running.contains_key(&id));
        }
        if !key.running {
            self.running.remove(&id);
            // Before the ledger, so a line added in between never counts as seen.
            let end = store.ledger_end(&id, key.ledger.length).ok();
            let (entries, end) = match store.entries(&id) {
                Ok(entries) => (entries, end),
                Err(_) => (Vec::new(), None),
            };
            let row = sidebar::row(meta, &entries, key.plan_revision, false, fold_before);
            return (row, end);
        }
        let followed = self.running.entry(id.clone()).or_default();
        let row = {
            let entries = followed.entries(store, &id).unwrap_or_default();
            sidebar::row(meta, entries, key.plan_revision, true, fold_before)
        };
        followed.trim(sidebar::trim);
        (row, None)
    }

    fn update(
        &mut self,
        threads: &Threads,
        store: &ThreadStore,
        meta: ThreadMeta,
        fold_before: &str,
    ) -> Result<&ThreadRow, String> {
        let (mut key, sent) = RowKey::read(threads, store, &meta.id)?;
        key.done_through = meta.done_through;
        let id = meta.id.clone();
        if let Some(entry) = self.entries.get_mut(&id)
            && entry.key == key
            && entry.row.meta.created_at == meta.created_at
        {
            entry.row.meta = meta;
        } else if let Some(entry) = self.restore(store, &meta, key) {
            self.entries.insert(id.clone(), entry);
        } else {
            let (mut row, end) = self.read(store, meta, &key, fold_before);
            if let Some(workers) = &mut row.active_workers
                && let Some(live) = threads.controls(&id)
            {
                workers.extend(live.canceller.active_helpers());
            }
            if end.is_some() {
                threads.saved_rows.changed();
            }
            self.entries.insert(id.clone(), Entry::new(key, row, end));
        }
        let entry = self.entries.get_mut(&id).expect("row loaded");
        entry.refresh(sent, fold_before);
        Ok(&entry.row)
    }
}

#[cfg(test)]
pub(super) fn thread_rows(threads: &Threads) -> Result<Vec<ThreadRow>, String> {
    changed_rows(threads, &[])
}

type Refreshed<'a> = (std::sync::MutexGuard<'a, Rows>, String);

/// The rows after reading these threads again, or every thread when none is named, and the time
/// before which rows fold.
fn refreshed<'a>(threads: &'a Threads, ids: &[String]) -> Result<Refreshed<'a>, String> {
    let deps = threads.deps();
    let store = deps.store();
    let fold = sidebar::fold_before(
        std::time::SystemTime::now(),
        deps.settings.threads.fold_done_after_hours,
    );
    let mut cache = threads
        .rows
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let delta = if cache.complete && !ids.is_empty() {
        ids.iter()
            .map(|id| store.meta(id))
            .collect::<Result<Vec<_>, _>>()
            .ok()
    } else {
        None
    };
    // A failed refresh must not certify a partial snapshot for the next notification.
    cache.complete = false;
    if let Some(metas) = delta {
        for meta in metas {
            cache.update(threads, &store, meta, &fold)?;
        }
    } else {
        let metas = store.list().map_err(|error| error.to_string())?;
        let present: std::collections::HashSet<_> = metas.iter().map(|m| &m.id).collect();
        let known = cache.entries.len();
        cache.entries.retain(|id, _| present.contains(id));
        if cache.entries.len() < known {
            threads.saved_rows.changed();
        }
        if cache.saved.is_none() {
            cache.saved = Some(threads.saved_rows.load());
        }
        cache.running.retain(|id, _| present.contains(id));
        for meta in metas {
            cache.update(threads, &store, meta, &fold)?;
        }
        // What is left belongs to threads that are gone.
        if let Some(left) = &mut cache.saved
            && !std::mem::take(left).is_empty()
        {
            threads.saved_rows.changed();
        }
    }
    cache.complete = true;
    Ok((cache, fold))
}

pub(super) fn changed_rows(threads: &Threads, ids: &[String]) -> Result<Vec<ThreadRow>, String> {
    let (cache, fold) = refreshed(threads, ids)?;
    let rows = cache
        .entries
        .values()
        .filter(|entry| !entry.row.meta.archived)
        .map(|entry| {
            let mut row = entry.row.clone();
            row.fold(&fold);
            row
        })
        .collect();
    Ok(sidebar::sorted(rows))
}

pub(super) fn visit_rows(
    threads: &Threads,
    deps: &super::SessionDeps,
    project: &std::path::Path,
    include: impl Fn(&ThreadMeta) -> bool,
    mut visit: impl FnMut(&ThreadRow) -> bool,
) -> Result<(), String> {
    let store = deps.store();
    let fold = sidebar::fold_before(
        std::time::SystemTime::now(),
        deps.settings.threads.fold_done_after_hours,
    );
    let mut cache = threads
        .rows
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    // A held exact path proves a copy is necessary. Always reload metadata,
    // queue state, active controls and the row key. A miss or changed owner
    // takes the complete scan, including other directories and nested paths.
    let exact = |m: &ThreadMeta| m.project.as_deref().map(std::path::Path::new) == Some(project);
    // Take before revalidation. A stale, moved or retired owner is forgotten,
    // even if the scan below fails to find a replacement.
    if let Some((path, id)) = cache.take_owner(project)
        && let Ok(meta) = store.meta(&id)
        && include(&meta)
        && exact(&meta)
        && !visit(cache.update(threads, &store, meta, &fold)?)
    {
        cache.recent.push_front((path, id));
        return Ok(());
    }
    #[cfg(test)]
    {
        cache.scans += 1;
    }
    let metas = store.scan().map_err(|error| error.to_string())?;
    let mut others = Vec::new();
    for meta in metas.filter(include) {
        if !exact(&meta) {
            others.push(meta);
            continue;
        }
        let row = cache.update(threads, &store, meta, &fold)?;
        if !visit(row) {
            let id = row.meta.id.clone();
            cache.recent.truncate(31);
            cache.recent.push_front((project.to_owned(), id));
            return Ok(());
        }
    }
    for meta in others {
        if !visit(cache.update(threads, &store, meta, &fold)?) {
            break;
        }
    }
    Ok(())
}

mod listing;
pub(super) use listing::listed;

#[tauri::command]
pub async fn mark_thread(
    threads: super::Shared<'_>,
    id: String,
    done: bool,
    activity: String,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    mark(&threads, &id, done, &activity)
}

pub(super) fn mark(threads: &Threads, id: &str, done: bool, activity: &str) -> Result<(), String> {
    let store = threads.deps().store();
    let through = if done {
        let meta = store.meta(id).map_err(|e| e.to_string())?;
        let entries = store.entries(id).map_err(|e| e.to_string())?;
        let (key, _) = RowKey::read(threads, &store, id)?;
        let row = sidebar::row(meta, &entries, key.plan_revision, key.running, "");
        if key.running
            || key.idle.is_some()
            || row.questions > 0
            || row.meta.archived
            || row.last_activity != activity
        {
            return Err(
                "The thread changed or still has pending work. Review it before marking it done."
                    .into(),
            );
        }
        Some(entries.last().map_or(0, |e| e.seq))
    } else {
        None
    };
    super::change_meta(threads, id, |meta| meta.done_through = through)
}
