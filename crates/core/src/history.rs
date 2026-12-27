//! Keep the transcripts being watched, so each window and phone receives only what changed.
//! One copy per thread serves every viewer: a revision remembers how much of its transcript
//! survives in that copy. The ledger projection remains authoritative, including edits to
//! older cards.
use std::collections::VecDeque;
use std::hash::{BuildHasher, Hasher};

use harness_contracts::{HistorySlice, HistoryWindow, ThreadItem, ThreadUpdate, ThreadView};

mod window;

/// The computer and its phones may each have a thread open.
const THREADS: usize = 4;
/// Serialized size of all copies, about half of what they take in memory. The thread read last
/// always stays, whatever its size.
const BYTES: usize = 32 << 20;
/// How far a slow viewer may fall behind before it needs a full reply.
const REVISIONS: usize = 512;
/// Nothing changed. Any real step is shorter at both ends.
const ALL: HistorySlice = HistorySlice {
    prefix: usize::MAX,
    suffix: usize::MAX,
};

pub struct HistoryCache {
    revision: u32,
    /// Least recently read first.
    threads: Vec<Transcripts>,
}

#[derive(Default)]
struct Transcripts {
    thread: String,
    bytes: usize,
    items: Vec<ThreadItem>,
    workers: Vec<(String, Vec<ThreadItem>)>,
    /// Oldest first. The last one is the copy itself.
    revisions: VecDeque<Kept>,
}

/// What a revision still shares with the copy: the main transcript, then each worker's.
struct Kept {
    revision: u32,
    slices: Vec<HistorySlice>,
}

impl Default for HistoryCache {
    fn default() -> Self {
        // A phone can return with a revision from before a restart. A random start keeps this
        // run from giving the same number to another transcript.
        let start = std::hash::RandomState::new().build_hasher().finish();
        Self {
            revision: start as u32,
            threads: vec![],
        }
    }
}

struct Count(usize);

impl std::io::Write for Count {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0 += bytes.len();
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn size(items: &[ThreadItem]) -> usize {
    let mut count = Count(0);
    for item in items {
        // Counting cannot fail, and an item that does not serialize never reaches a viewer.
        let _ = serde_json::to_writer(&mut count, item);
    }
    count.0
}

/// Bring the copy up to date, cloning only the changed range, and say what it kept.
fn replace(old: &mut Vec<ThreadItem>, current: &[ThreadItem], bytes: &mut usize) -> HistorySlice {
    let common = |(a, b): &(&ThreadItem, &ThreadItem)| a == b;
    let prefix = old.iter().zip(current).take_while(common).count();
    let suffix = old[prefix..]
        .iter()
        .rev()
        .zip(current[prefix..].iter().rev())
        .take_while(common)
        .count();
    let gone = prefix..old.len() - suffix;
    let changed = &current[prefix..current.len() - suffix];
    if gone.is_empty() && changed.is_empty() {
        return ALL;
    }
    *bytes = *bytes + size(changed) - size(&old[gone.clone()]);
    old.splice(gone, changed.iter().cloned());
    HistorySlice { prefix, suffix }
}

fn trim(items: &mut Vec<ThreadItem>, kept: HistorySlice, omitted: usize) {
    items.truncate(items.len() - kept.suffix);
    items.drain(..kept.prefix + omitted);
}

impl Transcripts {
    /// Whether anything changed since the last revision.
    fn replace(&mut self, view: &ThreadView) -> bool {
        let mut slices = vec![replace(&mut self.items, &view.items, &mut self.bytes)];
        let count = view.workers.len();
        let mut same = !self.revisions.is_empty() && self.workers.len() == count;
        for (_, gone) in self.workers.drain(count.min(self.workers.len())..) {
            self.bytes -= size(&gone);
        }
        self.workers.resize_with(count, Default::default);
        for ((id, old), worker) in self.workers.iter_mut().zip(&view.workers) {
            let moved = id != &worker.id;
            if moved {
                id.clone_from(&worker.id);
                self.bytes -= size(old);
                old.clear();
            }
            let slice = replace(old, &worker.items, &mut self.bytes);
            // Another worker's transcript is never a base, even when both are empty.
            slices.push(if moved {
                HistorySlice::default()
            } else {
                slice
            });
        }
        same &= slices.iter().all(|slice| *slice == ALL);
        if same {
            return false;
        }
        for kept in &mut self.revisions {
            kept.slices.resize_with(slices.len(), Default::default);
            for (old, step) in kept.slices.iter_mut().zip(&slices) {
                // What survived every step since is at least the shortest of each end.
                old.prefix = old.prefix.min(step.prefix);
                old.suffix = old.suffix.min(step.suffix);
            }
        }
        true
    }

    fn keep(&mut self, revision: u32) {
        if self.revisions.len() == REVISIONS {
            self.revisions.pop_front();
        }
        self.revisions.push_back(Kept {
            revision,
            slices: vec![ALL; self.workers.len() + 1],
        });
    }
}

impl HistoryCache {
    /// `window` says which old items the reply may leave out.
    pub fn update(
        &mut self,
        previous: Option<u32>,
        window: Option<&HistoryWindow>,
        mut view: ThreadView,
    ) -> ThreadUpdate {
        let mut held = match self.threads.iter().position(|t| t.thread == view.meta.id) {
            Some(at) => self.threads.remove(at),
            None => Transcripts {
                thread: view.meta.id.clone(),
                ..Default::default()
            },
        };
        // Only a revision given out earlier can be a base, never the one this read creates.
        let known = previous.filter(|token| held.revisions.iter().any(|k| k.revision == *token));
        if held.replace(&view) {
            self.revision = self.revision.wrapping_add(1).max(1);
            held.keep(self.revision);
        }
        let revision = held.revisions.back().map_or(0, |kept| kept.revision);
        let known = known.and_then(|token| held.revisions.iter().find(|k| k.revision == token));
        let base = known.map(|kept| kept.revision);
        let mut slices = known.map_or_else(
            || vec![HistorySlice::default(); view.workers.len() + 1],
            |kept| kept.slices.clone(),
        );
        let transcripts = std::iter::once(&view.items).chain(view.workers.iter().map(|w| &w.items));
        for (items, slice) in transcripts.zip(&mut slices) {
            // `ALL` becomes the whole transcript as a prefix.
            slice.prefix = slice.prefix.min(items.len());
            slice.suffix = slice.suffix.min(items.len() - slice.prefix);
        }
        let part = window.map(|window| window::part(window, base.is_some(), &view, &slices));
        let transcripts =
            std::iter::once(&mut view.items).chain(view.workers.iter_mut().map(|w| &mut w.items));
        for (at, (items, slice)) in transcripts.zip(&slices).enumerate() {
            trim(
                items,
                *slice,
                part.as_ref().map_or(0, |part| part.omitted[at]),
            );
        }
        let workers = slices.split_off(1);
        self.threads.push(held);
        self.forget();
        ThreadUpdate {
            base,
            revision,
            main: slices[0],
            workers,
            view,
            part,
        }
    }

    fn forget(&mut self) {
        while self.threads.len() > 1
            && (self.threads.len() > THREADS
                || self.threads.iter().map(|t| t.bytes).sum::<usize>() > BYTES)
        {
            self.threads.remove(0);
        }
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod window_tests;
