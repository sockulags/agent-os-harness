use super::*;
use harness_contracts::Decision;

#[test]
fn a_sidebar_change_survives_the_open_sessions_own_writes() {
    let dir = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(dir.path());
    let mut thread = store.create("Old title", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    store
        .update_meta(&id, |meta| {
            meta.title = "New title".into();
            meta.pinned = true;
        })
        .unwrap();
    thread.set_session("s1").unwrap();
    let meta = store.meta(&id).unwrap();
    assert_eq!(
        (meta.title.as_str(), meta.pinned, meta.session_id.as_deref()),
        ("New title", true, Some("s1"))
    );
    thread
        .append(ThreadEvent::UserMessage {
            text: "hi".into(),
            attachments: Vec::new(),
        })
        .unwrap();
    assert_eq!(store.entries(&id).unwrap().len(), 1);
    assert!(store.ledger_len(&id).unwrap() > 0);
    assert!(matches!(
        store.update_meta("../x", |_| {}),
        Err(LedgerError::NoThread(_))
    ));
}

#[test]
fn an_open_session_does_not_replace_unreadable_metadata_with_its_old_copy() {
    let home = tempfile::tempdir().unwrap();
    let mut thread = ThreadStore::new(home.path())
        .create("t", "fake", None)
        .unwrap();
    let path = thread.dir.join(META);
    std::fs::write(&path, "damaged").unwrap();
    assert!(matches!(
        thread.set_session("s1"),
        Err(LedgerError::Corrupt { .. })
    ));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "damaged");
    assert!(thread.meta().session_id.is_none());
}

fn events() -> Vec<ThreadEvent> {
    vec![
        ThreadEvent::UserMessage {
            text: "How does the probe work?".into(),
            attachments: Vec::new(),
        },
        ThreadEvent::Plan {
            plan_revision: None,
            entries: vec!["playbooks/investigation.md".into(), "Read the code".into()],
            statuses: vec!["completed".into(), "in_progress".into()],
        },
        ThreadEvent::Gate {
            rule: "begin-before-edit".into(),
            subject: "src/main.rs".into(),
            decision: Decision::Refused,
            reason: "This run has not begun.".into(),
        },
        ThreadEvent::AgentMessage {
            text: "It starts the agent.".into(),
        },
        ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        },
    ]
}

#[test]
fn replays_the_same_events_in_order_after_a_restart() {
    let home = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(home.path());
    let mut thread = store
        .create("Probe question", "claude", Some("/work/my-store"))
        .unwrap();
    let id = thread.meta().id.clone();
    for event in events() {
        thread.append(event).unwrap();
    }
    thread.set_session("session-1").unwrap();
    drop(thread);

    let store = ThreadStore::new(home.path());
    let mut thread = store.open(&id).unwrap();
    let replayed = thread.replay().unwrap();
    assert_eq!(
        replayed
            .iter()
            .map(|entry| entry.event.clone())
            .collect::<Vec<_>>(),
        events()
    );
    assert_eq!(
        replayed.iter().map(|entry| entry.seq).collect::<Vec<_>>(),
        [1, 2, 3, 4, 5]
    );
    assert_eq!(thread.meta().session_id.as_deref(), Some("session-1"));
    assert_eq!(thread.meta().project.as_deref(), Some("/work/my-store"));

    let next = thread
        .append(ThreadEvent::UserMessage {
            text: "And cancel?".into(),
            attachments: Vec::new(),
        })
        .unwrap();
    assert_eq!(next.seq, 6);
}

#[test]
fn a_torn_last_line_is_ignored_and_the_next_append_starts_clean() {
    let home = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(home.path());
    let mut thread = store.create("t", "codex", None).unwrap();
    let id = thread.meta().id.clone();
    thread
        .append(ThreadEvent::UserMessage {
            text: "one".into(),
            attachments: Vec::new(),
        })
        .unwrap();
    drop(thread);
    let ledger = home.path().join(&id).join(LEDGER);
    let mut file = OpenOptions::new().append(true).open(&ledger).unwrap();
    file.write_all(br#"{"seq":2,"at":"2026-12-08T00:00:00.000Z","event":{"type":"userMes"#)
        .unwrap();
    file.write_all(&[0xc3]).unwrap();
    drop(file);
    assert_eq!(store.entries(&id).unwrap().len(), 1);

    let mut thread = store.open(&id).unwrap();
    assert_eq!(thread.replay().unwrap().len(), 1);
    let entry = thread
        .append(ThreadEvent::UserMessage {
            text: "two".into(),
            attachments: Vec::new(),
        })
        .unwrap();
    assert_eq!(entry.seq, 2);
    assert_eq!(thread.replay().unwrap().len(), 2);
}

#[test]
fn a_complete_damaged_line_blocks_opening_for_append_even_at_the_end() {
    let home = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(home.path());
    let mut thread = store.create("t", "codex", None).unwrap();
    let id = thread.meta().id.clone();
    thread
        .append(ThreadEvent::UserMessage {
            text: "one".into(),
            attachments: Vec::new(),
        })
        .unwrap();
    drop(thread);
    let ledger = home.path().join(&id).join(LEDGER);
    let mut file = OpenOptions::new().append(true).open(&ledger).unwrap();
    file.write_all(b"not json\n").unwrap();
    assert!(matches!(
        store.open(&id),
        Err(LedgerError::Corrupt { line: 2, .. })
    ));
    file.write_all(b"{}\n").unwrap();
    assert!(matches!(
        store.entries(&id),
        Err(LedgerError::Corrupt { line: 2, .. })
    ));
}

#[test]
fn lists_threads_newest_first_and_refuses_odd_ids() {
    let home = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(home.path());
    assert!(store.list().unwrap().is_empty());
    let first = store
        .create("first", "claude", None)
        .unwrap()
        .meta()
        .clone();
    let second = store
        .create("second", "codex", None)
        .unwrap()
        .meta()
        .clone();
    std::fs::create_dir_all(home.path().join("not-a-thread")).unwrap();

    let listed = store.list().unwrap();
    assert_eq!(listed.len(), 2);
    assert!(listed.contains(&first) && listed.contains(&second));
    assert!(listed[0].created_at >= listed[1].created_at);
    assert!(matches!(
        store.open("../etc"),
        Err(LedgerError::NoThread(_))
    ));
    assert!(matches!(store.open("t0"), Err(LedgerError::NoThread(_))));
}

#[test]
fn admission_reads_only_as_far_as_needed_and_keeps_sidebar_order_separate() {
    let dir = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(dir.path().join("threads"));
    assert_eq!(store.scan().unwrap().count(), 0);
    for title in ["one", "two", "three"] {
        store.create(title, "fake", Some("project")).unwrap();
    }
    let mut scan = store.scan().unwrap();
    let first = scan.next().unwrap();
    let listed = store.list().unwrap();
    assert_eq!(listed.len(), 3);
    for row in listed.iter().filter(|row| row.id != first.id) {
        store
            .update_meta(&row.id, |meta| meta.archived = true)
            .unwrap();
    }
    let rest = scan.collect::<Vec<_>>();
    assert_eq!(rest.len(), 2);
    assert!(rest.iter().all(|row| row.archived));
    assert!(
        listed
            .windows(2)
            .all(|pair| pair[0].created_at >= pair[1].created_at)
    );
}

#[test]
fn simultaneous_metadata_changes_all_land() {
    let dir = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(dir.path());
    let id = store.create("0", "fake", None).unwrap().meta().id.clone();
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                for _ in 0..10 {
                    store
                        .update_meta(&id, |meta| {
                            meta.title = (meta.title.parse::<u32>().unwrap() + 1).to_string();
                        })
                        .unwrap();
                }
            });
        }
    });
    assert_eq!(store.meta(&id).unwrap().title, "80");
    let left = std::fs::read_dir(dir.path().join(&id)).unwrap().count();
    assert_eq!(left, 2, "only the ledger and the metadata remain");
}

#[test]
fn a_write_that_failed_halfway_does_not_spoil_the_thread() {
    let home = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(home.path());
    let mut thread = store.create("Full disk", "fake", None).unwrap();
    let say = |text: &str| ThreadEvent::AgentMessage { text: text.into() };
    thread.append(say("before")).unwrap();
    // What a full disk leaves: the start of the line, and an error to the caller.
    thread.file.write_all(b"{\"seq\":2,\"at\":").unwrap();
    thread.torn = true;
    thread.append(say("after")).unwrap();
    let texts: Vec<_> = thread
        .replay()
        .unwrap()
        .into_iter()
        .map(|e| (e.seq, e.event))
        .collect();
    assert_eq!(texts, [(1, say("before")), (2, say("after"))]);
}
