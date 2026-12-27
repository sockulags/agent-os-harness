use std::borrow::Borrow;

use harness_contracts::ThreadRow;

/// Rows in sidebar order: pinned first, then the most recent user message. Archived threads leave.
pub fn sorted<R: Borrow<ThreadRow>>(mut rows: Vec<R>) -> Vec<R> {
    rows.retain(|row| !row.borrow().meta.archived);
    rows.sort_by(|a, b| {
        let (a, b) = (a.borrow(), b.borrow());
        b.meta
            .pinned
            .cmp(&a.meta.pinned)
            .then_with(|| b.recency().cmp(a.recency()))
            .then_with(|| b.meta.id.cmp(&a.meta.id))
    });
    rows
}
