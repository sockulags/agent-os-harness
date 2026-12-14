use super::{RowKey, ThreadRow, ThreadStatus, Threads, sidebar};

pub(super) fn thread_rows(threads: &Threads) -> Result<Vec<ThreadRow>, String> {
    let mut rows = Vec::new();
    visit_rows(
        threads,
        |_| true,
        |row| {
            rows.push(row);
            true
        },
    )?;
    Ok(sidebar::sorted(rows))
}

pub(super) fn visit_rows(
    threads: &Threads,
    include: impl Fn(&super::ThreadMeta) -> bool,
    mut visit: impl FnMut(ThreadRow) -> bool,
) -> Result<(), String> {
    let deps = threads.deps();
    let store = deps.store();
    let fold_before = sidebar::fold_before(
        std::time::SystemTime::now(),
        deps.settings.threads.fold_done_after_hours,
    );
    let metas = store.list().map_err(|error| error.to_string())?;
    let mut cache = threads
        .rows
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    for meta in metas.into_iter().filter(include) {
        let key = RowKey {
            length: store.ledger_len(&meta.id).unwrap_or(0),
            running: threads.running(&meta.id),
            plan_revision: threads.sidebar_revision(&store, &meta.id)?,
        };
        let row = match cache.get(&meta.id) {
            Some((cached, row)) if *cached == key => ThreadRow {
                older: row.status == ThreadStatus::Done
                    && row.last_activity.as_str() < fold_before.as_str(),
                meta,
                ..row.clone()
            },
            _ => {
                let entries = store.entries(&meta.id).unwrap_or_default();
                let row =
                    sidebar::row(meta, &entries, key.plan_revision, key.running, &fold_before);
                cache.insert(row.meta.id.clone(), (key, row.clone()));
                row
            }
        };
        if !visit(row) {
            break;
        }
    }
    Ok(())
}
