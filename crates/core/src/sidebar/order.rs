use harness_contracts::ThreadRow;

/// Rows in sidebar order: pinned first, then the most recent user message. Archived threads leave.
pub fn sorted(mut rows: Vec<ThreadRow>) -> Vec<ThreadRow> {
    rows.retain(|row| !row.meta.archived);
    rows.sort_by(|a, b| {
        b.meta
            .pinned
            .cmp(&a.meta.pinned)
            .then_with(|| b.recency().cmp(a.recency()))
            .then_with(|| b.meta.id.cmp(&a.meta.id))
    });
    rows
}
