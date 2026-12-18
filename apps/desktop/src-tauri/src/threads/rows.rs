use super::{RowKey, ThreadMeta, ThreadRow, Threads, sidebar};
use harness_contracts::ThreadStatus;
use harness_core::ledger::ThreadStore;
use std::collections::HashMap;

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
    entries: HashMap<String, (RowKey, ThreadRow)>,
    complete: bool,
}

impl Rows {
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
            let entries = store.entries(&id).unwrap_or_default();
            let mut row = sidebar::row(meta, &entries, key.plan_revision, key.running, fold_before);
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

pub(super) fn thread_rows(threads: &Threads) -> Result<Vec<ThreadRow>, String> {
    changed_rows(threads, &[])
}

pub(super) fn changed_rows(threads: &Threads, ids: &[String]) -> Result<Vec<ThreadRow>, String> {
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
        for meta in metas {
            cache.update(threads, &store, meta, &fold)?;
        }
    }
    cache.complete = true;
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
    include: impl Fn(&ThreadMeta) -> bool,
    mut visit: impl FnMut(ThreadRow) -> bool,
) -> Result<(), String> {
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
    let metas = store.list().map_err(|error| error.to_string())?;
    for meta in metas.into_iter().filter(include) {
        if !visit(cache.update(threads, &store, meta, &fold)?.clone()) {
            break;
        }
    }
    Ok(())
}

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
