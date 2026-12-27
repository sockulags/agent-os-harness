//! Leaves out the items a page can do without until the reader asks for them.
use harness_contracts::{
    HistoryPart, HistorySlice, HistoryWindow, OlderItems, ThreadItem, ThreadView,
};

use super::size;

/// Bytes of the newest items, and pages of them. The page the reader sees first always goes.
const TAIL: usize = 64 << 10;
const PAGES: usize = 4;

/// The user still has to answer something in this item.
fn open(item: &ThreadItem) -> bool {
    match item {
        ThreadItem::Card { answer, .. } => answer.is_none(),
        ThreadItem::Turn { items, .. } => items.iter().any(open),
        ThreadItem::Activity { steps, .. } => steps.iter().any(open),
        _ => false,
    }
}

/// What the page counts as new since the last visit.
fn unseen(item: &ThreadItem, since: &str) -> bool {
    match item {
        ThreadItem::Agent { at, .. }
        | ThreadItem::Render { at, .. }
        | ThreadItem::Card { at, .. } => at.as_str() > since,
        _ => false,
    }
}

/// Walks back from the end: at least `least` items, then more while they fit in `bytes`.
fn back(items: &[ThreadItem], least: usize, most: usize, bytes: usize) -> usize {
    let mut start = items.len();
    let mut taken = 0;
    while start > 0 && items.len() - start < most {
        taken += size(&items[start - 1..start]);
        if items.len() - start >= least && taken > bytes {
            break;
        }
        start -= 1;
    }
    start
}

/// The newest item of each kind, and the newest request for proof, if it is among those left out.
/// So the page can still tell what came last and whether there is any.
fn last_of_each(items: &[ThreadItem], omitted: std::ops::Range<usize>) -> Vec<OlderItems> {
    let mut kinds = vec![];
    let mut proof = false;
    let mut found = vec![];
    for (start, item) in items.iter().enumerate().rev() {
        let kind = std::mem::discriminant(item);
        let mut wanted = !kinds.contains(&kind);
        if wanted {
            kinds.push(kind);
        }
        if let ThreadItem::User { text, .. } = item
            && !proof
            && crate::skills::tools::asks_for_proof(text)
        {
            proof = true;
            wanted = true;
        }
        if wanted && omitted.contains(&start) {
            found.push(OlderItems {
                worker: None,
                start,
                items: vec![item.clone()],
            });
        }
    }
    found
}

/// `slices` say what the page keeps from its base. Without a base (`known`) they are empty.
pub(super) fn part(
    window: &HistoryWindow,
    known: bool,
    view: &ThreadView,
    slices: &[HistorySlice],
) -> HistoryPart {
    let mut part = HistoryPart::default();
    let page = view.history_page_size.max(1) as usize;
    let workers = view.workers.iter().map(|w| (Some(&w.id), &w.items));
    let transcripts = std::iter::once((None, &view.items)).chain(workers);
    for ((worker, items), slice) in transcripts.zip(slices) {
        let need = window.needs.iter().find(|n| n.worker.as_ref() == worker);
        let held = need.map_or(items.len(), |need| need.held.min(items.len()));
        // A worker's transcript is closed until the page asks for it, but its question shows.
        let mut start = items.iter().position(open).unwrap_or(held).min(held);
        if worker.is_none() {
            start = start.min(back(items, page.div_ceil(2), page * PAGES, TAIL));
            if let Some(since) = window.since.as_deref().filter(|since| !since.is_empty()) {
                let new = items.iter().position(|item| unseen(item, since));
                start = start.min(new.unwrap_or(start));
            }
        }
        let changed = items.len() - slice.prefix - slice.suffix;
        let omitted = start.saturating_sub(slice.prefix).min(changed);
        part.omitted.push(omitted);
        if worker.is_none() && omitted > 0 {
            let omitted = slice.prefix..slice.prefix + omitted;
            part.older.extend(last_of_each(items, omitted));
        }
        let Some(need) = need else { continue };
        // The page has what it held before. A complete reply begins at `start` instead.
        let to = if known { held } else { start };
        let from = need.from.min(to);
        if from < to {
            let start = from + back(&items[from..to], 1, usize::MAX, window.bytes);
            part.older.push(OlderItems {
                worker: worker.cloned(),
                start,
                items: items[start..to].to_vec(),
            });
        }
    }
    part
}
