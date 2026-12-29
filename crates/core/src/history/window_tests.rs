use super::tests::{items, view};
use super::*;
use harness_contracts::{HistoryNeed, HistoryPart};

/// The page: `None` stands where an item was left out.
#[derive(Default)]
struct Page {
    revision: Option<u32>,
    main: Vec<Option<ThreadItem>>,
    workers: Vec<(String, Vec<Option<ThreadItem>>)>,
    /// How far back it wants the main transcript and each worker's.
    wanted: std::collections::HashMap<Option<String>, usize>,
}

fn missing(items: &[Option<ThreadItem>]) -> usize {
    items.iter().rposition(Option::is_none).map_or(0, |i| i + 1)
}

fn card(answer: Option<&str>) -> ThreadItem {
    ThreadItem::Card {
        id: "ask".into(),
        question: "Continue?".into(),
        options: vec![],
        answer: answer.map(Into::into),
        dismissed: false,
        at: "2026-12-08T00:00:00.000Z".into(),
        recommended: None,
        steps: vec![],
        auto: false,
        approval: None,
        set: None,
    }
}

fn user(text: &str) -> ThreadItem {
    ThreadItem::User {
        text: text.into(),
        attachments: vec![],
        at: "2026-12-08T00:00:00.000Z".into(),
        steered: false,
    }
}

fn agent(at: &str) -> ThreadItem {
    ThreadItem::Agent {
        text: "Done".into(),
        at: at.into(),
        media: vec![],
        diffs: vec![],
    }
}

impl Page {
    fn window(&self, bytes: usize) -> HistoryWindow {
        let need = |worker: Option<&String>, items: &[Option<ThreadItem>]| {
            let held = missing(items);
            let worker = worker.cloned();
            let from = self
                .wanted
                .get(&worker)
                .map_or(held, |from| held.min(*from));
            HistoryNeed { worker, held, from }
        };
        let mut needs = vec![];
        if self.revision.is_some() {
            needs.push(need(None, &self.main));
            let open = self.workers.iter();
            let open = open.filter(|(id, _)| self.wanted.contains_key(&Some(id.clone())));
            needs.extend(open.map(|(id, items)| need(Some(id), items)));
        }
        HistoryWindow {
            since: None,
            bytes,
            needs,
        }
    }

    fn receive(&mut self, update: ThreadUpdate) {
        let HistoryPart { omitted, older } = update.part.unwrap();
        if update.base.is_none() {
            self.main.clear();
            self.workers.clear();
        }
        let merge = |old: &[Option<ThreadItem>], new: &[ThreadItem], s: HistorySlice, gone| {
            let mut all = old[..s.prefix].to_vec();
            all.extend(std::iter::repeat_n(None, gone));
            all.extend(new.iter().cloned().map(Some));
            all.extend_from_slice(&old[old.len() - s.suffix..]);
            all
        };
        self.main = merge(&self.main, &update.view.items, update.main, omitted[0]);
        let rows = update.view.workers.iter().zip(&update.workers).enumerate();
        self.workers = rows
            .map(|(i, (row, slice))| {
                let old = self.workers.get(i).filter(|(id, _)| *id == row.id);
                let old = old.map_or(&[][..], |(_, items)| items);
                let items = merge(old, &row.items, *slice, omitted[i + 1]);
                (row.id.clone(), items)
            })
            .collect();
        for part in older {
            let target = match &part.worker {
                None => &mut self.main,
                Some(id) => &mut self.workers.iter_mut().find(|(w, _)| w == id).unwrap().1,
            };
            for (at, item) in (part.start..).zip(part.items) {
                target[at] = Some(item);
            }
        }
        self.revision = Some(update.revision);
    }

    /// What is here is the ledger's, at its own index.
    fn check(&self, now: &ThreadView) {
        let same = |held: &[Option<ThreadItem>], real: &[ThreadItem]| {
            assert_eq!(held.len(), real.len());
            for (held, real) in held.iter().zip(real) {
                assert!(held.as_ref().is_none_or(|held| held == real));
            }
        };
        same(&self.main, &now.items);
        assert_eq!(self.workers.len(), now.workers.len());
        for ((id, items), row) in self.workers.iter().zip(&now.workers) {
            assert_eq!(id, &row.id);
            same(items, &row.items);
        }
    }

    fn read(&mut self, cache: &mut HistoryCache, now: &ThreadView, bytes: usize) -> usize {
        let window = self.window(bytes);
        let update = cache.update(self.revision, Some(&window), now.clone());
        let sent = serde_json::to_vec(&update).unwrap().len();
        self.receive(update);
        self.check(now);
        sent
    }
}

fn first(cache: &mut HistoryCache, since: Option<&str>, now: &ThreadView) -> Page {
    let mut page = Page::default();
    let window = HistoryWindow {
        since: since.map(Into::into),
        ..page.window(TEST_BYTES)
    };
    page.receive(cache.update(None, Some(&window), now.clone()));
    page.check(now);
    page
}

const TEST_BYTES: usize = 4 << 10;

#[test]
fn the_first_reply_has_the_newest_items_whatever_the_length_of_the_thread() {
    let mut cache = HistoryCache::default();
    let long = "a".repeat(20_000);
    let now = view("t", &long, &[("w", &long), ("x", &long)]);
    let mut page = Page::default();
    let sent = page.read(&mut cache, &now, TEST_BYTES);
    assert!(sent < 10_000, "{sent}");
    assert_eq!(missing(&page.main), 20_000 - 48);
    assert_eq!(missing(&page.workers[0].1), 20_000);
    // A page from before this change gets everything.
    let whole = cache.update(None, None, now.clone());
    assert_eq!((whole.view, whole.part), (now, None));
}

#[test]
fn large_items_count_by_their_size_and_the_first_page_always_goes() {
    let mut cache = HistoryCache::default();
    let mut now = view("t", "", &[]);
    now.items = vec![
        ThreadItem::Error {
            message: "x".repeat(20 << 10)
        };
        100
    ];
    assert_eq!(missing(&first(&mut cache, None, &now).main), 94);
}

#[test]
fn older_items_come_in_portions_and_a_lost_one_is_asked_for_again() {
    let mut cache = HistoryCache::default();
    let long = "a".repeat(2_000);
    let mut now = view("t", &long, &[("w", &long), ("x", &long)]);
    let mut page = Page::default();
    page.read(&mut cache, &now, TEST_BYTES);
    page.wanted.insert(None, 0);
    page.wanted.insert(Some("w".into()), 0);
    let mut reads = 0;
    while missing(&page.main) > 0 || missing(&page.workers[0].1) > 0 {
        let left = missing(&page.main);
        // The turn goes on while the reader waits.
        now.items.extend(items("b"));
        let window = page.window(TEST_BYTES);
        drop(cache.update(page.revision, Some(&window), now.clone()));
        let sent = page.read(&mut cache, &now, TEST_BYTES);
        assert!(sent < 3 * TEST_BYTES, "{sent}");
        assert!(missing(&page.main) < left || left == 0);
        reads += 1;
    }
    assert!(reads > 5);
    // The transcript nobody opened stays out.
    assert_eq!(missing(&page.workers[1].1), 2_000);
}

#[test]
fn a_complete_reply_keeps_what_the_page_already_had() {
    let long = "a".repeat(1_000);
    let now = view("t", &long, &[("w", &long)]);
    let mut page = Page::default();
    page.read(&mut HistoryCache::default(), &now, TEST_BYTES);
    page.wanted.insert(None, 700);
    page.wanted.insert(Some("w".into()), 0);
    while missing(&page.main) > 700 || missing(&page.workers[0].1) > 0 {
        page.read(&mut HistoryCache::default(), &now, TEST_BYTES);
    }
    // Harness restarted: no revision is known.
    page.read(&mut HistoryCache::default(), &now, TEST_BYTES);
    assert!(missing(&page.main) <= 700);
    assert_eq!(missing(&page.workers[0].1), 0);
}

#[test]
fn the_reply_reaches_open_questions_and_what_is_new() {
    let mut cache = HistoryCache::default();
    let long = "a".repeat(500);
    let mut now = view("t", &long, &[("w", &long), ("x", &long)]);
    now.items[80] = agent("2026-12-08T00:00:01.000Z");
    now.items[200] = card(Some("Yes"));
    now.items[300] = ThreadItem::Turn {
        summary: String::new(),
        items: vec![card(None)],
        seconds: None,
        input_tokens: 0,
        output_tokens: 0,
    };
    now.workers[1].items[450] = card(None);
    let page = first(&mut cache, None, &now);
    assert_eq!(missing(&page.main), 300);
    assert_eq!(missing(&page.workers[0].1), 500);
    assert_eq!(missing(&page.workers[1].1), 450);
    let since = |at| missing(&first(&mut HistoryCache::default(), Some(at), &now).main);
    assert_eq!(since("2026-12-08T00:00:00.500Z"), 80);
    assert_eq!(since("2026-12-08T00:00:02.000Z"), 300);
    assert_eq!(since(""), 300);
}

#[test]
fn the_newest_item_of_each_kind_and_a_request_for_proof_come_along() {
    let mut cache = HistoryCache::default();
    let mut now = view("t", &"a".repeat(500), &[]);
    now.items[10] = user("Now /proof, please");
    now.items[11] = agent("2026-12-08T00:00:00.000Z");
    now.items[20] = user("See src/proof and /proof/x");
    now.items[30] = agent("2026-12-08T00:00:00.000Z");
    let page = first(&mut cache, None, &now);
    let here = page.main[..452].iter().enumerate();
    let here: Vec<_> = here.filter(|(_, item)| item.is_some()).collect();
    assert_eq!(
        here.iter().map(|(i, _)| *i).collect::<Vec<_>>(),
        [10, 20, 30]
    );
    assert_eq!(missing(&page.main), 452);
}

/// Any mix of pages, edits, lost replies and requests: nothing wrong is shown, and asking
/// for everything ends with everything.
#[test]
fn every_window_shows_only_items_of_the_view_it_answers() {
    let mut seed = 11_u64;
    let mut next = |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    let mut cache = HistoryCache::default();
    let mut pages: Vec<Page> = (0..3).map(|_| Page::default()).collect();
    let mut texts = ["a".repeat(120), "b".repeat(60), "c".repeat(60)];
    for step in 0..2_000 {
        let text = &mut texts[next(3)];
        // Most changes are at the end, as in a turn.
        let from = if next(3) == 0 {
            next(text.len() + 1)
        } else {
            text.len()
        };
        let to = (from + next(3)).min(text.len());
        text.replace_range(from..to, ["", "x", "y", "xyz"][next(4)]);
        let mut now = view("t", &texts[0], &[("v", &texts[1]), ("w", &texts[2])]);
        now.history_page_size = 4;
        if next(40) == 0 {
            cache = HistoryCache::default();
        }
        let page = &mut pages[next(3)];
        match next(12) {
            0 => drop(page.wanted.insert(None, next(100))),
            1 => drop(page.wanted.insert(Some("w".into()), 0)),
            2 => *page = Page::default(),
            _ => {}
        }
        if next(5) == 0 {
            cache.update(page.revision, Some(&page.window(200)), now.clone());
            continue;
        }
        page.read(&mut cache, &now, 200);
        if step % 50 == 0 {
            for worker in [None, Some("v".to_string()), Some("w".to_string())] {
                page.wanted.insert(worker, 0);
            }
            let mut reads = 0;
            while missing(&page.main) + missing(&page.workers[0].1) + missing(&page.workers[1].1)
                > 0
            {
                page.read(&mut cache, &now, 200);
                reads += 1;
                assert!(reads < 400);
            }
        }
    }
}
