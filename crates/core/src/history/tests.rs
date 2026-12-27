use super::*;
use harness_contracts::{LedgerEntry, Role, RunState, ThreadEvent, ThreadMeta};

pub(super) fn items(s: &str) -> Vec<ThreadItem> {
    s.chars()
        .map(|c| ThreadItem::Error {
            message: c.to_string(),
        })
        .collect()
}

/// A thread with one letter per item, and its workers as id and transcript.
pub(super) fn view(id: &str, main: &str, workers: &[(&str, &str)]) -> ThreadView {
    let meta = ThreadMeta {
        id: id.into(),
        ..ThreadMeta::default()
    };
    let started: Vec<_> = (1..)
        .zip(workers)
        .map(|(seq, (id, _))| LedgerEntry {
            seq,
            worker: Some((*id).into()),
            at: "2026-12-08T00:00:00.000Z".into(),
            event: ThreadEvent::WorkerStarted {
                worker: (*id).into(),
                role: Role::Reader,
                provider: "fake".into(),
                model: None,
                model_set: false,
            },
        })
        .collect();
    let mut view = crate::view::thread_view(meta, &started, RunState::default(), false);
    view.items = items(main);
    assert_eq!(view.workers.len(), workers.len());
    for (row, (_, text)) in view.workers.iter_mut().zip(workers) {
        row.items = items(text);
    }
    view
}

/// The reader in `threadUpdates.ts`: it asks from the last reply it received.
#[derive(Default)]
struct Viewer(Option<(u32, ThreadView)>);

impl Viewer {
    fn ask(&self, cache: &mut HistoryCache, now: &ThreadView) -> ThreadUpdate {
        let known = self.0.as_ref().filter(|(_, v)| v.meta.id == now.meta.id);
        cache.update(known.map(|(revision, _)| *revision), None, now.clone())
    }
    fn receive(&mut self, update: ThreadUpdate) {
        let ThreadUpdate {
            base,
            revision,
            main,
            workers,
            mut view,
            part,
        } = update;
        assert_eq!(part, None);
        let old = base.map(|base| {
            let (revision, old) = self.0.take().unwrap();
            assert_eq!((base, &old.meta.id), (revision, &view.meta.id));
            old
        });
        let merge = |old: Option<&[ThreadItem]>, new: &mut Vec<ThreadItem>, kept: HistorySlice| {
            let old = old.unwrap_or_default();
            assert!(kept.prefix + kept.suffix <= old.len());
            let mut all = old[..kept.prefix].to_vec();
            all.append(new);
            all.extend_from_slice(&old[old.len() - kept.suffix..]);
            *new = all;
        };
        merge(old.as_ref().map(|v| &v.items[..]), &mut view.items, main);
        assert_eq!(view.workers.len(), workers.len());
        for (i, (row, kept)) in view.workers.iter_mut().zip(workers).enumerate() {
            let old = old.as_ref().and_then(|v| v.workers.get(i));
            let old = old.filter(|w| w.id == row.id).map(|w| &w.items[..]);
            merge(old, &mut row.items, kept);
        }
        self.0 = Some((revision, view));
    }
    /// How many items the reply carried, and whether it was a full one.
    fn read(&mut self, cache: &mut HistoryCache, now: &ThreadView) -> (usize, bool) {
        let update = self.ask(cache, now);
        let workers = update.view.workers.iter().map(|w| w.items.len());
        let sent = update.view.items.len() + workers.sum::<usize>();
        let full = update.base.is_none();
        self.receive(update);
        assert_eq!(&self.0.as_ref().unwrap().1, now);
        (sent, full)
    }
}

#[test]
fn every_viewer_of_a_thread_receives_only_what_changed() {
    let mut cache = HistoryCache::default();
    let mut viewers: Vec<Viewer> = (0..20).map(|_| Viewer::default()).collect();
    let mut text = "abcdefghij".repeat(20);
    for viewer in &mut viewers {
        assert_eq!(
            viewer.read(&mut cache, &view("t", &text, &[("w", "xyz")])),
            (203, true)
        );
    }
    for _ in 0..10 {
        text.push('k');
        let now = view("t", &text, &[("w", "xyz")]);
        for viewer in &mut viewers {
            assert_eq!(viewer.read(&mut cache, &now), (1, false));
        }
    }
    assert_eq!(cache.threads.len(), 1);
    assert_eq!(cache.threads[0].revisions.len(), 11);
}

#[test]
fn viewers_of_different_threads_do_not_displace_each_other() {
    let mut cache = HistoryCache::default();
    let names = ["a", "b", "c", "d", "e"];
    let mut viewers: Vec<Viewer> = names.iter().map(|_| Viewer::default()).collect();
    let mut round = |text: &str, count: usize| -> Vec<(usize, bool)> {
        let pairs = viewers.iter_mut().zip(names).take(count);
        pairs
            .map(|(v, id)| v.read(&mut cache, &view(id, text, &[])))
            .collect()
    };
    round("abc", THREADS);
    assert_eq!(round("abcd", THREADS), [(1, false); THREADS]);
    // One more than the cache holds: complete replies, never a wrong one.
    round("abcde", 5);
    assert_eq!(round("abcdef", 5), [(6, true); 5]);
    // The fifth leaves again and the others recover.
    round("abcdefg", THREADS);
    assert_eq!(round("abcdefgh", THREADS), [(1, false); THREADS]);
}

#[test]
fn a_lost_reply_or_a_slow_viewer_continues_from_its_own_base() {
    let mut cache = HistoryCache::default();
    let (mut desktop, mut phone) = (Viewer::default(), Viewer::default());
    let mut text = "a".repeat(100);
    desktop.read(&mut cache, &view("t", &text, &[]));
    phone.read(&mut cache, &view("t", &text, &[]));
    for _ in 0..REVISIONS - 2 {
        text.push('b');
        desktop.read(&mut cache, &view("t", &text, &[]));
    }
    text.push('b');
    // The connection drops with this reply on its way.
    drop(phone.ask(&mut cache, &view("t", &text, &[])));
    assert_eq!(
        phone.read(&mut cache, &view("t", &text, &[])),
        (REVISIONS - 1, false)
    );
    let stale = Viewer(phone.0.clone());
    for _ in 0..REVISIONS {
        text.push('c');
        desktop.read(&mut cache, &view("t", &text, &[]));
    }
    phone = stale;
    assert_eq!(
        phone.read(&mut cache, &view("t", &text, &[])),
        (text.len(), true)
    );
    assert_eq!(cache.threads[0].revisions.len(), REVISIONS);
}

#[test]
fn a_revision_from_before_a_restart_is_not_a_base() {
    let mut phone = Viewer::default();
    phone.read(&mut HistoryCache::default(), &view("t", "abc", &[]));
    let mut restarted = HistoryCache::default();
    Viewer::default().read(&mut restarted, &view("t", "xyz", &[]));
    assert_eq!(
        phone.read(&mut restarted, &view("t", "xyzw", &[])),
        (4, true)
    );
}

#[test]
fn copies_are_bounded_by_size_and_the_open_thread_always_stays() {
    let mut cache = HistoryCache::default();
    let huge = |id: &str| {
        let mut view = view(id, "a", &[("w", "b")]);
        view.workers[0].items[0] = ThreadItem::Error {
            message: "x".repeat(BYTES / 2),
        };
        view
    };
    cache.update(None, None, view("small", "abc", &[]));
    cache.update(None, None, huge("one"));
    assert_eq!(cache.threads.len(), 2);
    cache.update(None, None, huge("two"));
    let held = |cache: &HistoryCache| -> Vec<String> {
        cache.threads.iter().map(|t| t.thread.clone()).collect()
    };
    assert_eq!(held(&cache), ["two"]);
    let mut larger = huge("two");
    larger.items.extend(huge("two").workers.remove(0).items);
    let before = cache.update(None, None, larger.clone());
    assert!(cache.threads[0].bytes > BYTES);
    assert_eq!(
        cache.update(Some(before.revision), None, larger).base,
        Some(before.revision)
    );
    // Replaced and removed text no longer counts.
    cache.update(None, None, view("two", "abc", &[]));
    assert_eq!(cache.threads[0].bytes, size(&items("abc")));
}

/// Any mix of viewers, edits, lost replies and overlapping reads ends with the ledger's view.
#[test]
fn every_reply_reconstructs_the_view_it_answers() {
    let mut seed = 7_u64;
    let mut next = |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    let mut cache = HistoryCache::default();
    let mut viewers: Vec<Viewer> = (0..4).map(|_| Viewer::default()).collect();
    let mut threads: Vec<(String, Vec<(String, String)>)> = vec![Default::default(); 6];
    let mut deltas = 0;
    for _ in 0..20_000 {
        let at = next(threads.len());
        let (main, workers) = &mut threads[at];
        match next(8) {
            0 => workers.push((next(1000).to_string(), String::new())),
            1 if !workers.is_empty() => drop(workers.remove(next(workers.len()))),
            _ => {}
        }
        let pick = next(workers.len() + 1);
        let text = workers.get_mut(pick).map_or(main, |(_, text)| text);
        let from = next(text.len() + 1);
        let to = from + next(text.len() - from + 1).min(2);
        text.replace_range(from..to, ["", "a", "b", "ab"][next(4)]);
        workers.sort();
        workers.dedup_by(|a, b| a.0 == b.0);
        let (main, workers) = &threads[at];
        let pairs: Vec<_> = workers.iter().map(|(a, b)| (&a[..], &b[..])).collect();
        let now = view(&format!("t{at}"), main, &pairs);
        let viewer = &mut viewers[next(4)];
        if next(5) == 0 {
            viewer.ask(&mut cache, &now);
        } else {
            deltas += usize::from(!viewer.read(&mut cache, &now).1);
        }
        let held = cache.threads.last().unwrap();
        let workers = held.workers.iter().map(|(_, items)| size(items));
        assert_eq!(held.bytes, size(&held.items) + workers.sum::<usize>());
        assert!(cache.threads.len() <= THREADS);
    }
    assert!(deltas > 1000, "{deltas}");
}
