use super::{RowKey, ThreadMeta, ThreadRow, Threads, sidebar};
use harness_contracts::ThreadStatus;
use harness_core::ledger::{Followed, ThreadStore};
use std::collections::{HashMap, VecDeque};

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
                length: store.ledger_len(id).unwrap_or(0),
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

#[derive(Default)]
pub(super) struct Rows {
    listed: Option<harness_core::thread_list::Listed>,
    entries: HashMap<String, (RowKey, ThreadRow)>,
    complete: bool,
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
    ) -> ThreadRow {
        let id = meta.id.clone();
        #[cfg(test)]
        {
            self.replays += usize::from(!key.running || !self.running.contains_key(&id));
        }
        if !key.running {
            self.running.remove(&id);
            let entries = store.entries(&id).unwrap_or_default();
            return sidebar::row(meta, &entries, key.plan_revision, false, fold_before);
        }
        let followed = self.running.entry(id.clone()).or_default();
        let row = {
            let entries = followed.entries(store, &id).unwrap_or_default();
            sidebar::row(meta, entries, key.plan_revision, true, fold_before)
        };
        followed.trim(sidebar::trim);
        row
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
        if let Some((cached, row)) = self.entries.get_mut(&id)
            && *cached == key
        {
            row.meta = meta;
        } else {
            let mut row = self.read(store, meta, &key, fold_before);
            key.apply(&mut row);
            if let Some(workers) = &mut row.active_workers
                && let Some(live) = threads.controls(&id)
            {
                workers.extend(live.canceller.active_helpers());
            }
            self.entries.insert(id.clone(), (key, row));
        }
        let row = &mut self.entries.get_mut(&id).expect("row loaded").1;
        // A message can enter the queue without a new ledger entry. Use its original
        // submit time even after the lead picks it up in a later batch.
        if let Some(sent) = sent {
            row.last_message_at = Some(sent);
        }
        row.fold(fold_before);
        Ok(row)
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
        cache.entries.retain(|id, _| present.contains(id));
        cache.running.retain(|id, _| present.contains(id));
        for meta in metas {
            cache.update(threads, &store, meta, &fold)?;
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
        .filter(|(_, row)| !row.meta.archived)
        .map(|(_, row)| {
            let mut row = row.clone();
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
