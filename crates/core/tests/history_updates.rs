use harness_contracts::{LedgerEntry, Role, Settings, ThreadEvent};
use harness_core::{
    history::HistoryCache,
    mcp::McpServer,
    session::{SessionDeps, stored_view},
};
use std::{io::Write, time::Instant};

#[tokio::test]
async fn a_small_update_does_not_transfer_old_turns_or_worker_transcripts() {
    let root = tempfile::tempdir().unwrap();
    let settings = Settings::default();
    let deps = SessionDeps {
        legacy_workflow: false,
        home: root.path().into(),
        mcp: std::sync::Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
        settings,
        providers: vec![],
        probe: None,
        notify: None,
        live: None,
    };
    for tools in [false, true] {
        let thread = deps.store().create("Test", "fake", None).unwrap();
        let id = thread.meta().id.clone();
        drop(thread);
        let mut file =
            std::fs::File::create(root.path().join("threads").join(&id).join("ledger.jsonl"))
                .unwrap();
        let mut seq = 0;
        let mut add = |worker: Option<&str>, event: ThreadEvent| {
            seq += 1;
            let row = LedgerEntry {
                seq,
                worker: worker.map(String::from),
                event,
                at: "2026-12-08T00:00:00.000Z".into(),
            };
            writeln!(file, "{}", serde_json::to_string(&row).unwrap()).unwrap();
        };
        if tools {
            add(
                None,
                ThreadEvent::WorkerStarted {
                    worker: "w".into(),
                    role: Role::Reader,
                    provider: "fake".into(),
                    model: None,
                    model_set: false,
                },
            );
        }
        for i in 1..=2000 {
            add(
                None,
                ThreadEvent::UserMessage {
                    text: format!("Question {i}"),
                    attachments: vec![],
                },
            );
            if tools {
                add(
                    None,
                    ThreadEvent::ToolUse {
                        tool: "read".into(),
                        arguments: i.to_string(),
                        result: "b".repeat(512),
                    },
                );
                add(
                    Some("w"),
                    ThreadEvent::AgentMessage {
                        text: "c".repeat(1024),
                    },
                );
            }
            add(
                None,
                ThreadEvent::AgentMessage {
                    text: "a".repeat(1024),
                },
            );
            add(
                None,
                ThreadEvent::TurnEnded {
                    stop_reason: "end_turn".into(),
                },
            );
            if [20, 200, 2000].contains(&i) {
                let read = || stored_view(&deps, &id).unwrap();
                let mut cache = HistoryCache::default();
                let before = cache.update(None, None, read());
                let mut token = before.revision;
                let mut full = vec![];
                let mut partial = vec![];
                let mut sizes = (0, 0);
                let samples = if std::env::var_os("HARNESS_HISTORY_TIMINGS").is_some() {
                    23
                } else {
                    1
                };
                for n in 0..samples {
                    // Same new activity appended to the same history on both paths.
                    let load = || {
                        let mut view = read();
                        view.items.push(harness_contracts::ThreadItem::Error {
                            message: format!("event {n}"),
                        });
                        view
                    };
                    let start = Instant::now();
                    let all = serde_json::to_vec(&load()).unwrap();
                    let elapsed = start.elapsed().as_micros();
                    let start = Instant::now();
                    let delta = cache.update(Some(token), None, load());
                    let bytes = serde_json::to_vec(&delta).unwrap();
                    let changed = start.elapsed().as_micros();
                    if n >= 3 {
                        full.push(elapsed);
                        partial.push(changed);
                    }
                    assert_eq!(delta.base, Some(token));
                    assert_eq!(delta.main.prefix, before.view.items.len());
                    assert_eq!(delta.view.items.len(), 1);
                    if tools {
                        assert!(before.view.workers[0].items.len() >= i);
                        assert!(delta.view.workers[0].items.is_empty());
                    }
                    assert!(bytes.len() < 8192);
                    sizes = (all.len(), bytes.len());
                    token = delta.revision;
                }
                let times = |mut t: Vec<u128>| {
                    t.sort_unstable();
                    (t.len() == 20).then(|| ((t[9] + t[10]) / 2, t[18]))
                };
                println!(
                    "turns={i} tools={tools} bytes={sizes:?} full_us={:?} update_us={:?}",
                    times(full),
                    times(partial)
                );
                let fresh = read();
                let reset = cache.update(Some(token.wrapping_add(1)), None, fresh.clone());
                assert_eq!(reset.base, None);
                assert_eq!(reset.view, fresh);
            }
        }
    }
}
