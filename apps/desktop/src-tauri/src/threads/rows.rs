use super::{RowKey, ThreadMeta, ThreadRow, Threads, sidebar};
use harness_core::ledger::ThreadStore;
use std::collections::HashMap;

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
        let key = RowKey {
            length: store.ledger_len(&meta.id).unwrap_or(0),
            running: threads.running(&meta.id),
            plan_revision: threads.sidebar_revision(store, &meta.id)?,
        };
        let id = meta.id.clone();
        if let Some((cached, row)) = self.entries.get_mut(&id)
            && *cached == key
        {
            row.meta = meta;
        } else {
            let entries = store.entries(&id).unwrap_or_default();
            let mut row = sidebar::row(meta, &entries, key.plan_revision, key.running, fold_before);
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
        if let Some(sent) = threads.queued.last_submission(&id) {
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
