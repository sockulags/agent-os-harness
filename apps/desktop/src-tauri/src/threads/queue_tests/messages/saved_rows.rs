//! Rows kept between runs must be the ones a full read of the ledgers gives.
use super::*;
use harness_contracts::ThreadEvent;
use harness_core::ledger::ThreadStore;
use rows::saved::{self, FILE};
use std::fs;
use std::path::Path;

mod random;

fn start(deps: &SessionDeps) -> Threads {
    Threads::new(deps.clone(), deps.providers.clone(), Default::default())
}

/// The list, and every row behind it, archived ones too.
fn list(threads: &Threads) -> (Vec<ThreadRow>, Vec<ThreadRow>) {
    let shown = thread_rows(threads).unwrap();
    (shown, threads.rows.lock().unwrap().all())
}

fn replays(threads: &Threads) -> usize {
    threads.rows.lock().unwrap().replays
}

/// A start that has no saved rows to use.
fn read_whole(deps: &SessionDeps) -> (Vec<ThreadRow>, Vec<ThreadRow>) {
    let threads = start(deps);
    threads.rows.lock().unwrap().ignore_saved();
    list(&threads)
}

fn said(text: &str) -> ThreadEvent {
    ThreadEvent::UserMessage {
        text: text.into(),
        attachments: vec![],
    }
}

fn reply(text: &str) -> ThreadEvent {
    ThreadEvent::AgentMessage { text: text.into() }
}

fn ended(reason: &str) -> ThreadEvent {
    ThreadEvent::TurnEnded {
        stop_reason: reason.into(),
    }
}

fn thread(store: &ThreadStore, title: &str) -> String {
    let mut thread = store.create(title, "fake", None).unwrap();
    for event in [said("go"), reply("It is done."), ended("end_turn")] {
        thread.append(event).unwrap();
    }
    thread.meta().id.clone()
}

fn ledger(home: &Path, id: &str) -> PathBuf {
    home.join("threads").join(id).join("ledger.jsonl")
}

/// Rewrites a file at a time of its own, as an edit by hand does.
fn rewrite(path: &Path, bytes: &[u8], at: std::time::SystemTime) {
    fs::write(path, bytes).unwrap();
    let file = fs::File::options().write(true).open(path).unwrap();
    file.set_modified(at).unwrap();
}

fn modified(path: &Path) -> std::time::SystemTime {
    fs::metadata(path).unwrap().modified().unwrap()
}

#[tokio::test]
async fn a_start_reads_only_the_ledgers_that_changed() {
    let (home, deps, threads) = test_threads().await;
    let store = deps.store();
    let ids: Vec<_> = (0..40).map(|n| thread(&store, &n.to_string())).collect();
    for id in &ids[..10] {
        store.update_meta(id, |meta| meta.archived = true).unwrap();
    }
    let before = list(&threads);
    assert_eq!(replays(&threads), 40);
    saved::save(&threads);

    let next = start(&deps);
    assert_eq!(list(&next), before);
    assert_eq!(replays(&next), 0);
    store.open(&ids[20]).unwrap().append(said("more")).unwrap();
    // Harness crashed before it saved this one, and it alone is read again.
    let crashed = start(&deps);
    assert_eq!(list(&crashed), read_whole(&deps));
    assert_eq!(replays(&crashed), 1);

    // An edit that keeps the length shows by its time, or else by the ledger's end.
    let path = ledger(home.path(), &ids[21]);
    let text = fs::read_to_string(&path).unwrap();
    let edited = text.replace("It is done.", "It is lost.");
    assert!(edited != text && edited.len() == text.len());
    let at = modified(&path);
    for edited_at in [at + Duration::from_secs(1), at] {
        rewrite(&path, text.as_bytes(), at);
        let threads = start(&deps);
        list(&threads);
        saved::save(&threads);
        rewrite(&path, edited.as_bytes(), edited_at);
        let next = start(&deps);
        assert_eq!(list(&next), read_whole(&deps));
        assert_eq!(replays(&next), 1);
    }
}

/// What it is, the queue before it, and the change itself.
type Change<'a> = (&'a str, &'a str, Box<dyn Fn() + 'a>);

/// Each of these changes the row and leaves the end of the ledger as it was.
#[tokio::test]
async fn everything_a_row_depends_on_is_checked_again() {
    let (home, deps, _threads) = test_threads().await;
    let store = deps.store();
    let copy = home.path().join("thread-worktrees/thread-1");
    let link = home.path().join("project/.git/worktrees/one");
    fs::create_dir_all(link.parent().unwrap()).unwrap();
    fs::create_dir_all(&copy).unwrap();
    let project = Some(copy.display().to_string());
    let mut open = store.create("one", "fake", None).unwrap();
    let id = open.meta().id.clone();
    let path = ledger(home.path(), &id);
    let folder = home.path().join("threads").join(&id);
    store
        .update_meta(&id, |meta| meta.project = project.clone())
        .unwrap();
    let start_with = |events: Vec<ThreadEvent>, queue: &str| {
        fs::write(folder.join("waiting.json"), queue).unwrap();
        fs::write(&path, "").unwrap();
        let mut open = store.open(&id).unwrap();
        for event in events {
            open.append(event).unwrap();
        }
        // Long enough to push everything else out of the part compared at the end.
        open.append_from(Some("w1"), reply(&"x".repeat(900)))
            .unwrap();
        let threads = start(&deps);
        let rows = list(&threads);
        saved::save(&threads);
        rows
    };
    let changes: [Change; 6] = [
        (
            "an edit with the same length",
            "{}",
            Box::new(|| {
                let text = fs::read_to_string(&path).unwrap();
                let at = modified(&path) + Duration::from_secs(1);
                rewrite(&path, text.replace("done", "lost").as_bytes(), at);
            }),
        ),
        (
            "a queue that was emptied",
            r#"{"revision":1,"pending":[{"text":"later","attachments":[]}]}"#,
            Box::new(|| fs::remove_file(folder.join("waiting.json")).unwrap()),
        ),
        (
            "the copy's project",
            "{}",
            Box::new(|| {
                fs::write(copy.join(".git"), format!("gitdir: {}", link.display())).unwrap()
            }),
        ),
        (
            "marked done",
            "{}",
            Box::new(|| {
                let through = store.entries(&id).unwrap().last().unwrap().seq;
                store
                    .update_meta(&id, |meta| meta.done_through = Some(through))
                    .unwrap();
            }),
        ),
        (
            "the plan's revision",
            "{}",
            Box::new(|| {
                let state = harness_contracts::RunState {
                    plan_revision: 8,
                    ..Default::default()
                };
                let text = serde_json::to_vec(&state).unwrap();
                fs::write(folder.join("run.json"), text).unwrap();
            }),
        ),
        (
            "paused",
            "{}",
            Box::new(|| {
                let state = harness_contracts::RunState {
                    user_paused: Some(true),
                    ..Default::default()
                };
                let text = serde_json::to_vec(&state).unwrap();
                fs::write(folder.join("run.json"), text).unwrap();
            }),
        ),
    ];
    open.append(said("go")).unwrap();
    for (what, queue, change) in changes {
        store
            .update_meta(&id, |meta| meta.done_through = None)
            .unwrap();
        let plan = ThreadEvent::Plan {
            plan_revision: Some(7),
            entries: vec!["Build".into()],
            statuses: vec![],
        };
        let mut events = vec![said("go"), reply("It is done."), ended("end_turn")];
        if what.contains("plan") {
            let question = ThreadEvent::Card {
                plan_revision: Some(7),
                id: "plan".into(),
                question: "Run it?".into(),
                options: vec!["Run it".into()],
                recommended: None,
                steps: vec!["Build".into()],
                approval: None,
                set: None,
            };
            events.extend([plan, question]);
        }
        let before = start_with(events, queue);
        change();
        let after = list(&start(&deps));
        assert_eq!(after, read_whole(&deps), "{what}");
        assert_ne!(after, before, "{what} must show");
    }
    // An empty ledger takes its time from the metadata.
    fs::write(&path, "").unwrap();
    let threads = start(&deps);
    list(&threads);
    saved::save(&threads);
    let earlier = "2026-12-01T10:00:00.000Z";
    store
        .update_meta(&id, |meta| meta.created_at = earlier.into())
        .unwrap();
    for threads in [threads, start(&deps)] {
        assert_eq!(list(&threads).1[0].last_activity, earlier);
    }
}

#[tokio::test]
async fn a_missing_damaged_or_foreign_file_means_reading_the_ledgers() {
    let (home, deps, threads) = test_threads().await;
    for n in 0..3 {
        thread(&deps.store(), &n.to_string());
    }
    let rows = list(&threads);
    saved::save(&threads);
    let path = home.path().join(FILE);
    let good = fs::read_to_string(&path).unwrap();
    let version = env!("CARGO_PKG_VERSION");
    assert_eq!(good.matches(version).count(), 1);
    let half = good[..good.len() / 2].to_owned();
    let older = good.replace(version, "0.0.1");
    let newer = good.replace(version, "99.0.0");
    let other_shape = r#"{"made_by":{"format":9},"rows":7}"#.to_owned();
    for text in [
        half,
        older,
        newer,
        other_shape,
        String::new(),
        "\0\0".into(),
    ] {
        fs::write(&path, &text).unwrap();
        let next = start(&deps);
        assert_eq!(list(&next), rows);
        assert_eq!(replays(&next), 3);
        // The next save repairs it.
        saved::save(&next);
        let repaired = start(&deps);
        assert_eq!(list(&repaired), rows);
        assert_eq!(replays(&repaired), 0);
    }
    fs::remove_file(&path).unwrap();
    assert_eq!(list(&start(&deps)), rows);
    // A folder in its place cannot be read or replaced, and harms nothing.
    fs::create_dir(&path).unwrap();
    let next = start(&deps);
    assert_eq!(list(&next), rows);
    saved::save(&next);
}

#[tokio::test]
async fn running_threads_and_unreadable_ledgers_are_never_saved() {
    let (home, deps, threads) = test_threads().await;
    let store = deps.store();
    let [idle, running, broken] = ["idle", "running", "broken"].map(|title| thread(&store, title));
    let session = ThreadSession::open(deps.clone(), &running).unwrap();
    let controls = threads.adopt(session).await;
    controls.scheduled.store(true, Ordering::SeqCst);
    let path = ledger(home.path(), &broken);
    let good = fs::read(&path).unwrap();
    fs::write(&path, [&good[..], b"broken\n"].concat()).unwrap();
    list(&threads);
    saved::save(&threads);
    let text = fs::read_to_string(home.path().join(FILE)).unwrap();
    assert!(text.contains(&idle));
    assert!(!text.contains(&running) && !text.contains(&broken));
    controls.scheduled.store(false, Ordering::SeqCst);
    list(&threads);
    saved::save(&threads);
    let text = fs::read_to_string(home.path().join(FILE)).unwrap();
    assert!(text.contains(&running));
}

#[tokio::test]
async fn a_deleted_thread_leaves_the_file_at_once() {
    let (home, deps, threads) = test_threads().await;
    let store = deps.store();
    let [gone, kept] = ["gone", "kept"].map(|title| thread(&store, title));
    let path = home.path().join(FILE);
    list(&threads);
    saved::save(&threads);
    let remove = |id: &str| {
        store.update_meta(id, |meta| meta.archived = true).unwrap();
        harness_core::storage::delete_thread(home.path(), id).unwrap();
    };
    remove(&gone);
    saved::forget(&threads, &gone);
    let text = fs::read_to_string(&path).unwrap();
    assert!(!text.contains(&gone) && text.contains(&kept));
    // Before the first list nothing is known of the other rows.
    remove(&kept);
    saved::forget(&start(&deps), &kept);
    assert!(!path.exists());
}

#[cfg(unix)]
#[tokio::test]
async fn the_file_is_as_private_as_the_metadata() {
    use std::os::unix::fs::PermissionsExt;
    let (home, deps, threads) = test_threads().await;
    let id = thread(&deps.store(), "one");
    list(&threads);
    saved::save(&threads);
    let mode = |path: PathBuf| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    let meta = home.path().join("threads").join(id).join("meta.json");
    assert_eq!(mode(home.path().join(FILE)), mode(meta));
}

#[tokio::test]
async fn two_apps_on_one_home_leave_a_whole_file() {
    let (_home, deps, threads) = test_threads().await;
    for n in 0..20 {
        thread(&deps.store(), &n.to_string());
    }
    let rows = list(&threads);
    saved::save(&threads);
    let other = start(&deps);
    list(&other);
    std::thread::scope(|scope| {
        for threads in [&threads, &other] {
            scope.spawn(move || {
                for _ in 0..50 {
                    threads.saved_rows.changed();
                    saved::save(threads);
                }
            });
        }
        for _ in 0..50 {
            let next = start(&deps);
            assert_eq!(list(&next), rows);
            assert_eq!(replays(&next), 0);
        }
    });
}
