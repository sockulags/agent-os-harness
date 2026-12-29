//! Homes changed at random between starts, always compared with reading every ledger.
use super::*;
use harness_contracts::WaitingInbox;
use std::collections::HashMap;

/// Small and repeatable; the test names the seed that failed.
struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % limit as u64) as usize
    }
}

fn event(random: &mut Random) -> ThreadEvent {
    let id = format!("q{}", random.below(3));
    match random.below(9) {
        0 | 1 => said("next"),
        2 => reply("First. Second."),
        3 => ended("end_turn"),
        4 => ended("cancelled"),
        5 => ThreadEvent::Error {
            message: "No header row.".into(),
        },
        6 => ThreadEvent::Card {
            plan_revision: None,
            id,
            question: "Which one?".into(),
            options: vec!["A".into(), "B".into()],
            recommended: None,
            steps: vec![],
            approval: None,
            set: None,
        },
        7 => ThreadEvent::CardAnswer {
            id,
            answer: "A".into(),
            auto: false,
        },
        _ => ThreadEvent::WorkerFinished {
            worker: "w1".into(),
            state: harness_contracts::WorkerState::Failed,
            report: String::new(),
            files: vec![],
        },
    }
}

/// One change to a home while Harness is closed, or while it runs without saving after.
fn edit(home: &Path, store: &ThreadStore, random: &mut Random, clock: &mut u64) {
    let metas = store.list().unwrap();
    if metas.is_empty() || random.below(12) == 0 {
        thread(store, "new");
        return;
    }
    let id = metas[random.below(metas.len())].id.clone();
    let path = ledger(home, &id);
    if !path.exists() {
        fs::write(&path, "").unwrap();
    }
    let bytes = fs::read(&path).unwrap();
    *clock += 1;
    let later = std::time::SystemTime::now() + Duration::from_secs(*clock);
    let folder = home.join("threads").join(&id);
    let copy = home.join("thread-worktrees/thread-1");
    match random.below(17) {
        0..=3 => {
            if let Ok(mut thread) = store.open(&id) {
                thread.append(event(random)).unwrap();
            }
        }
        // The same length, with another time.
        4 | 5 => {
            let text = String::from_utf8_lossy(&bytes);
            let text = text
                .replace("end_turn", "END_TURN")
                .replace("First", "Third");
            rewrite(&path, text.as_bytes(), later);
        }
        // The same length and time, as after a restore: only the end tells.
        6 => {
            let at = modified(&path);
            let start = bytes.len().saturating_sub(300);
            let text = String::from_utf8_lossy(&bytes[start..]).replace("-", "+");
            rewrite(&path, &[&bytes[..start], text.as_bytes()].concat(), at);
        }
        7 => rewrite(&path, &bytes[..random.below(bytes.len() + 1)], later),
        8 => rewrite(&path, &[&bytes[..], b"broken\n"].concat(), later),
        9 => {
            let state = harness_contracts::RunState {
                plan_revision: random.below(3) as u64,
                user_paused: Some(random.below(2) == 0),
                ..Default::default()
            };
            fs::write(folder.join("run.json"), serde_json::to_vec(&state).unwrap()).unwrap();
        }
        10 => {
            let inbox = WaitingInbox {
                last_submitted_at: (random.below(2) == 0)
                    .then(|| "2026-12-30T10:00:00.000Z".into()),
                pending: vec![message("later"); random.below(2)],
                ..Default::default()
            };
            let text = serde_json::to_vec(&inbox).unwrap();
            fs::write(folder.join("waiting.json"), text).unwrap();
        }
        11 => {
            let last = bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
            store
                .update_meta(&id, |meta| match random.below(5) {
                    0 => meta.pinned = !meta.pinned,
                    1 => meta.archived = !meta.archived,
                    2 => meta.done_through = Some(last),
                    3 => meta.created_at = "2026-12-01T10:00:00.000Z".into(),
                    _ => meta.title = "Another name".into(),
                })
                .unwrap();
        }
        12 => {
            let project = Some(copy.display().to_string());
            store
                .update_meta(&id, |meta| meta.project = project)
                .unwrap();
        }
        // The copy's link to its project comes and goes without a trace in the thread.
        13 if copy.exists() => fs::remove_dir_all(&copy).unwrap(),
        13 => {
            fs::create_dir_all(&copy).unwrap();
            let link = home.join("project/.git/worktrees/one");
            fs::create_dir_all(link.parent().unwrap()).unwrap();
            fs::write(copy.join(".git"), format!("gitdir: {}\n", link.display())).unwrap();
        }
        14 => fs::remove_dir_all(&folder).unwrap(),
        15 => fs::remove_file(&path).unwrap(),
        _ => {
            let file = home.join(FILE);
            let saved = fs::read(&file).unwrap_or_default();
            fs::write(file, &saved[..random.below(saved.len() + 1)]).unwrap();
        }
    }
}

#[tokio::test]
async fn saved_rows_equal_freshly_read_ones_after_any_edits_between_starts() {
    let (_home, first, _threads) = test_threads().await;
    let (mut read, mut used) = (0, 0);
    let mut seen = HashMap::new();
    for seed in 1..=20 {
        let home = tempfile::tempdir().unwrap();
        let deps = SessionDeps {
            home: home.path().to_owned(),
            ..first.clone()
        };
        let store = deps.store();
        let mut random = Random(u64::wrapping_mul(seed, 0x9E37_79B9_7F4A_7C15));
        let mut clock = 0;
        for n in 0..6 {
            thread(&store, &n.to_string());
        }
        for _ in 0..12 {
            let threads = start(&deps);
            // Some starts look for a free folder before they show the list.
            if random.below(4) == 0 {
                let _ = threads.held_directories(home.path(), &deps);
            }
            let rows = list(&threads);
            let whole = read_whole(&deps);
            for (row, whole) in rows.1.iter().zip(&whole.1) {
                assert_eq!(row, whole, "seed {seed}");
            }
            read += replays(&threads);
            used += rows.1.len() - replays(&threads).min(rows.1.len());
            for row in rows.1 {
                *seen.entry(format!("{:?}", row.status)).or_insert(0) += 1;
            }
            // Changes while it runs, and a crash instead of an exit now and then.
            for _ in 0..random.below(3) {
                edit(home.path(), &store, &mut random, &mut clock);
                list(&threads);
            }
            if random.below(4) > 0 {
                saved::save(&threads);
            }
            for _ in 0..random.below(5) {
                edit(home.path(), &store, &mut random, &mut clock);
            }
        }
    }
    // The edits must leave both kinds, or the comparison above says little.
    assert!(read > 200 && used > 500, "{read} read, {used} used");
    assert!(seen.len() >= 5, "{seen:?}");
}
