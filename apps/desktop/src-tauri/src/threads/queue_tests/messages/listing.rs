use super::*;
use harness_contracts::{ListVersion, ThreadEvent, ThreadList};

/// Lays an answer on the list a page holds.
fn receive(page: &mut (ListVersion, Vec<ThreadRow>), answer: ThreadList) {
    let ThreadList::Update(update) = answer else {
        panic!("a page that names a version gets an update");
    };
    if update.base.is_none() {
        page.1 = update.rows;
    } else {
        page.1.retain(|row| {
            !update.removed.contains(&row.meta.id)
                && !update.rows.iter().any(|new| new.meta.id == row.meta.id)
        });
        for (row, place) in update.rows.into_iter().zip(update.places) {
            page.1.insert(place, row);
        }
    }
    assert_eq!(page.1.len(), update.total);
    page.0 = update.version;
}

#[tokio::test]
async fn two_pages_that_lose_answers_hold_what_a_new_app_reads() {
    let (_home, deps, mut threads) = test_threads().await;
    let store = deps.store();
    let mut state: usize = 7;
    let mut below = |end: usize| {
        state = (state * 75 + 74) % 65537;
        state % end
    };
    let mut ids: Vec<String> = Vec::new();
    let mut pages = vec![(ListVersion::default(), Vec::new()); 2];
    let mut told: Vec<std::collections::BTreeSet<String>> = vec![Default::default(); 2];
    for step in 0..250 {
        let changed = if ids.is_empty() || below(6) == 0 {
            let made = store.create(&format!("Thread {step}"), "fake", None);
            ids.push(made.unwrap().meta().id.clone());
            ids.last().unwrap().clone()
        } else {
            let id = ids[below(ids.len())].clone();
            let say = |event| store.open(&id).unwrap().append(event).unwrap();
            match below(8) {
                0 => store
                    .update_meta(&id, |meta| meta.title = format!("Renamed {step}"))
                    .map(|_| ())
                    .unwrap(),
                1 => store
                    .update_meta(&id, |meta| meta.archived ^= true)
                    .map(|_| ())
                    .unwrap(),
                2 => store
                    .update_meta(&id, |meta| meta.pinned ^= true)
                    .map(|_| ())
                    .unwrap(),
                3 => drop(threads.queued.push(&id, message("waiting"))),
                4 => {
                    say(ThreadEvent::UserMessage {
                        text: "next".into(),
                        attachments: vec![],
                    });
                }
                5 => {
                    say(ThreadEvent::Error {
                        message: "stopped".into(),
                    });
                }
                6 => {
                    say(ThreadEvent::TurnEnded {
                        stop_reason: "end_turn".into(),
                    });
                }
                _ => {
                    std::fs::remove_dir_all(deps.home.join("threads").join(&id)).unwrap();
                    ids.retain(|known| *known != id);
                }
            }
            id
        };
        for changes in &mut told {
            changes.insert(changed.clone());
        }
        if below(50) == 0 {
            threads = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
        }
        // The other callers read the same rows and must not disturb a page.
        if below(3) == 0 {
            threads.status_of(std::slice::from_ref(&changed));
        }
        let reader = below(2);
        let named: Vec<_> = std::mem::take(&mut told[reader]).into_iter().collect();
        let answer = rows::listed(&threads, &named, Some(&pages[reader].0)).unwrap();
        if below(5) == 0 {
            told[reader].extend(named);
            continue; // The answer is lost, and the page asks again later.
        }
        receive(&mut pages[reader], answer);
        let fresh = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
        assert_eq!(pages[reader].1, thread_rows(&fresh).unwrap(), "step {step}");
    }
}

#[tokio::test]
async fn one_event_sends_one_row_and_an_earlier_page_still_gets_plain_rows() {
    let (_home, deps, threads) = test_threads().await;
    for n in 0..200 {
        let title = format!("Thread {n}");
        deps.store().create(&title, "fake", None).unwrap();
    }
    let mut page = (ListVersion::default(), Vec::new());
    let whole = rows::listed(&threads, &[], Some(&page.0)).unwrap();
    receive(&mut page, whole);
    let id = page.1[120].meta.id.clone();
    deps.store()
        .open(&id)
        .unwrap()
        .append(ThreadEvent::AgentMessage { text: "Hi".into() })
        .unwrap();
    let named = [id];
    let answer = rows::listed(&threads, &named, Some(&page.0)).unwrap();
    assert!(serde_json::to_vec(&answer).unwrap().len() < 800);
    receive(&mut page, answer);

    let plain = serde_json::to_value(rows::listed(&threads, &named, None).unwrap()).unwrap();
    assert_eq!(plain, serde_json::to_value(&page.1).unwrap());
    assert!(plain.is_array());
}

#[tokio::test]
async fn rows_that_fold_as_time_passes_are_sent_with_the_next_event() {
    let (_home, deps, threads) = test_threads().await;
    let make = |title: &str| {
        let made = deps.store().create(title, "fake", None).unwrap();
        made.meta().id.clone()
    };
    let (old, new) = (make("Old"), make("New"));
    let past = |meta: &mut harness_contracts::ThreadMeta| {
        meta.created_at = "2026-01-01T10:00:00.000Z".into();
    };
    deps.store().update_meta(&old, past).unwrap();
    let hours = |hours| {
        let mut settings = deps.settings.clone();
        settings.threads.fold_done_after_hours = hours;
        let text = serde_json::to_vec(&settings).unwrap();
        std::fs::write(deps.home.join("settings.json"), text).unwrap();
    };
    hours(1_000_000);
    let mut page = (ListVersion::default(), Vec::new());
    let whole = rows::listed(&threads, &[], Some(&page.0)).unwrap();
    receive(&mut page, whole);
    assert!(page.1.iter().all(|row| !row.older));
    hours(24);
    let next = rows::listed(&threads, &[new], Some(&page.0)).unwrap();
    receive(&mut page, next);
    let older: Vec<_> = page.1.iter().filter(|row| row.older).collect();
    assert_eq!(older.len(), 1);
    assert_eq!(older[0].meta.id, old);
}
