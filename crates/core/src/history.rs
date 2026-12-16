//! Keep one window's previous transcripts, never one cache per open session.
//! The ledger projection remains authoritative, including edits to older cards.
use harness_contracts::{HistorySlice, ThreadItem, ThreadUpdate, ThreadView};

#[derive(Default)]
pub struct HistoryCache {
    revision: u32,
    thread: String,
    items: Vec<ThreadItem>,
    workers: Vec<(String, Vec<ThreadItem>)>,
}

fn compress(old: &mut Vec<ThreadItem>, current: &mut Vec<ThreadItem>) -> HistorySlice {
    let common = |(a, b): &(&ThreadItem, &ThreadItem)| a == b;
    let prefix = old.iter().zip(current.iter()).take_while(common).count();
    let suffix = old[prefix..]
        .iter()
        .rev()
        .zip(current[prefix..].iter().rev())
        .take_while(common)
        .count();
    let end = current.len() - suffix;
    // Keep ownership of the old, unchanged items. Clone only the changed range.
    old.splice(
        prefix..old.len() - suffix,
        current[prefix..end].iter().cloned(),
    );
    current.truncate(end);
    current.drain(..prefix);
    HistorySlice { prefix, suffix }
}

impl HistoryCache {
    pub fn update(&mut self, previous: Option<u32>, mut view: ThreadView) -> ThreadUpdate {
        let base = previous
            .filter(|&token| self.thread == view.meta.id && token == self.revision && token != 0);
        if base.is_none() {
            self.thread.clone_from(&view.meta.id);
            self.items.clear();
            self.workers.clear();
        }
        let main = compress(&mut self.items, &mut view.items);
        self.workers
            .resize_with(view.workers.len(), Default::default);
        let workers = self
            .workers
            .iter_mut()
            .zip(&mut view.workers)
            .map(|((id, old), worker)| {
                if id != &worker.id {
                    id.clone_from(&worker.id);
                    old.clear();
                }
                compress(old, &mut worker.items)
            })
            .collect();
        self.revision = self.revision.wrapping_add(1).max(1);
        ThreadUpdate {
            base,
            revision: self.revision,
            main,
            workers,
            view,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn items(s: &str) -> Vec<ThreadItem> {
        s.chars()
            .map(|c| ThreadItem::Error {
                message: c.to_string(),
            })
            .collect()
    }
    #[test]
    fn history_reconstructs_after_edits_truncation_and_repeated_items() {
        let mut cache = vec![];
        for value in [
            "abcdef", "abcdef", "abXdef", "YabXdef", "Ydef", "Ydefg", "", "aa", "a", "aa",
        ] {
            let mut last = cache.clone();
            let mut next = items(value);
            let slice = compress(&mut cache, &mut next);
            last.splice(slice.prefix..last.len() - slice.suffix, next);
            assert_eq!(last, items(value));
            assert_eq!(cache, last);
        }
    }
}
