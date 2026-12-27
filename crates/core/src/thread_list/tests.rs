use super::*;
use crate::sidebar;
use harness_contracts::{ThreadMeta, ThreadStatus};

/// xorshift, so that a failing seed can be run again.
struct Random(u64);

impl Random {
    fn below(&mut self, end: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        usize::try_from(self.0 % end as u64).unwrap()
    }
}

fn row(id: usize, now: usize) -> ThreadRow {
    let meta = ThreadMeta {
        id: format!("t{id}"),
        title: format!("Thread {id}"),
        provider: "fake".into(),
        created_at: at(now),
        ..Default::default()
    };
    sidebar::row(meta, &[], 0, false, "")
}

fn at(minute: usize) -> String {
    format!("2026-12-01T{:02}:{:02}:00.000Z", minute / 60, minute % 60)
}

/// What the page does with an answer. None when it cannot use it.
fn merge(held: &[ThreadRow], update: &ListUpdate) -> Option<Vec<ThreadRow>> {
    if update.base.is_none() {
        return Some(update.rows.clone());
    }
    let mut rows = held.to_vec();
    rows.retain(|row| {
        !update.removed.contains(&row.meta.id)
            && !update.rows.iter().any(|new| new.meta.id == row.meta.id)
    });
    for (row, &place) in update.rows.iter().zip(&update.places) {
        (place <= rows.len()).then(|| rows.insert(place, row.clone()))?;
    }
    (rows.len() == update.total).then_some(rows)
}

/// Makes one random change to the threads the app has.
fn change(random: &mut Random, all: &mut Vec<ThreadRow>, made: &mut usize, now: usize) {
    if all.is_empty() || random.below(8) == 0 {
        *made += 1;
        all.push(row(*made, now));
        return;
    }
    let picked = random.below(all.len());
    let row = &mut all[picked];
    match random.below(8) {
        0 => row.meta.title = format!("Renamed at {now}"),
        1 => row.meta.archived ^= true,
        2 => row.meta.pinned ^= true,
        3 => row.last_message_at = Some(at(now)),
        4 => row.status = ThreadStatus::Running,
        5 => row.status = ThreadStatus::Idle,
        6 => row.last_activity = at(now),
        _ => {
            all.swap_remove(picked);
        }
    }
}

fn listed(all: &mut [ThreadRow], now: usize) -> Vec<&ThreadRow> {
    for row in &mut *all {
        row.fold(&at(now.saturating_sub(20)));
    }
    sidebar::sorted(all.iter().collect())
}

#[test]
fn every_viewer_ends_with_the_whole_list_whatever_was_lost() {
    for seed in 1..=300 {
        let mut random = Random(seed);
        let (mut all, mut made) = (Vec::new(), 0);
        let mut server = Listed::new("run".into());
        let mut viewers = vec![(ListVersion::default(), Vec::new()); 3];
        for now in 0..120 {
            for _ in 0..random.below(3) {
                change(&mut random, &mut all, &mut made, now);
            }
            if random.below(40) == 0 {
                server = Listed::new(format!("run after {now}"));
            }
            let rows = listed(&mut all, now);
            let reader = random.below(viewers.len());
            let (version, held) = &mut viewers[reader];
            let update = server.answer(&rows, version);
            if random.below(4) == 0 {
                continue; // The answer never arrives.
            }
            *held = merge(held, &update).expect("an answer to the list the viewer holds");
            *version = update.version;
            assert!(held.iter().eq(rows), "seed {seed}, step {now}");
        }
    }
}

#[test]
fn an_answer_holds_only_what_changed() {
    let mut all: Vec<_> = (0..500).map(|id| row(id, id)).collect();
    let mut server = Listed::new("run".into());
    let whole = server.answer(&listed(&mut all, 0), &ListVersion::default());
    assert_eq!((whole.base, whole.rows.len()), (None, 500));
    let same = server.answer(&listed(&mut all, 0), &whole.version);
    assert_eq!(same.version, whole.version);
    assert!(same.rows.is_empty() && same.removed.is_empty());

    all[7].last_message_at = Some(at(900));
    all[8].meta.archived = true;
    let next = server.answer(&listed(&mut all, 0), &whole.version);
    assert_eq!((next.places.as_slice(), next.total), ([0].as_slice(), 499));
    assert_eq!(next.removed, ["t8"]);
    let size = |update: &ListUpdate| serde_json::to_vec(update).unwrap().len();
    assert!(size(&next) < 700, "{}", size(&next));
    assert!(size(&whole) > 100_000);
}

#[test]
fn a_version_from_another_run_or_the_future_gets_everything() {
    let mut all = vec![row(1, 1)];
    let mut server = Listed::new("run".into());
    server.answer(&listed(&mut all, 0), &ListVersion::default());
    for (list, revision) in [("earlier run", 1), ("run", 2), ("", 0), ("run", 0)] {
        let held = ListVersion {
            list: list.into(),
            revision,
        };
        let update = server.answer(&listed(&mut all, 0), &held);
        assert_eq!((update.base, update.rows.len()), (None, 1), "{held:?}");
    }
}

/// The page's own tests replay these answers. Set `UPDATE_FIXTURES=1` to write them again.
#[test]
fn recorded_answers_are_current() {
    let mut random = Random(14);
    let (mut all, mut made) = (Vec::new(), 0);
    let mut server = Listed::new("first".into());
    let mut version = ListVersion::default();
    let mut steps = Vec::new();
    for now in 0..40 {
        change(&mut random, &mut all, &mut made, now);
        if now == 25 {
            server = Listed::new("second".into());
        }
        let rows = listed(&mut all, now);
        let answer = server.answer(&rows, &version);
        let lost = random.below(5) == 0;
        if !lost {
            version = answer.version.clone();
        }
        steps.push(serde_json::json!({ "answer": answer, "lost": lost, "whole": rows }));
    }
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/desktop/src/fixtures/list-updates.json");
    let lines: Vec<_> = steps.iter().map(ToString::to_string).collect();
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, format!("[\n{}\n]\n", lines.join(",\n"))).unwrap();
    }
    let saved: Vec<serde_json::Value> =
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert_eq!(saved, steps);
}
