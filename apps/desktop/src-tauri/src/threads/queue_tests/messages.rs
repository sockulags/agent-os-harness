use super::*;

fn message(text: &str) -> Queued {
    Queued {
        night: None,
        text: text.into(),
        attachments: Vec::new(),
    }
}

async fn test_threads() -> (tempfile::TempDir, SessionDeps, Threads) {
    let home = tempfile::tempdir().unwrap();
    let work = home.path().join("skills/work");
    std::fs::create_dir_all(&work).unwrap();
    std::fs::write(work.join("SKILL.md"), "# Work").unwrap();
    let mut settings = Settings::default();
    assert_eq!(settings.threads.max_parallel, 3);
    settings.agent_os.path = Some(home.path().display().to_string());
    settings.threads.max_parallel = 2;
    std::fs::write(
        home.path().join("settings.json"),
        serde_json::to_vec(&settings).unwrap(),
    )
    .unwrap();
    let deps = SessionDeps {
        home: home.path().to_owned(),
        mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
        settings,
        providers: vec![ProviderDefinition {
            id: "fake".into(),
            command: "unused".into(),
            args: vec![],
            env: Default::default(),
            login_hint: None,
        }],
        probe: None,
        notify: None,
        live: None,
    };
    let threads = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    (home, deps, threads)
}

#[tokio::test]
#[ignore = "manual timing on a local Git fixture"]
async fn isolated_thread_latency() {
    let (home, mut deps, _) = test_threads().await;
    deps.probe = Some(CapabilityMatrix {
        date: String::new(),
        os: String::new(),
        harness_version: String::new(),
        providers: vec![ready(&deps.providers[0])],
    });
    let threads = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    let project = home.path().join("repo");
    assert!(
        std::process::Command::new("git")
            .args(["clone", "--quiet", "--local"])
            .arg(std::env::var_os("STUDY_FIXTURE").unwrap())
            .arg(&project)
            .status()
            .unwrap()
            .success()
    );
    let mut waiting = deps
        .store()
        .create("busy", "fake", Some(&project.display().to_string()))
        .unwrap();
    waiting
        .append(harness_contracts::ThreadEvent::Card {
            id: "q".into(),
            plan_revision: None,
            question: "Which layout?".into(),
            options: vec!["A".into(), "B".into()],
            recommended: None,
            steps: vec![],
        })
        .unwrap();
    for i in 0..23 {
        let start = Instant::now();
        let copy = threads.admit(None, Some(project.clone())).unwrap().unwrap();
        let checkout = start.elapsed();
        let mut session = ThreadSession::create(
            threads.deps(),
            "fake",
            Some(copy.clone()),
            "Start",
            Default::default(),
        )
        .unwrap();
        session.own_thread().unwrap();
        let _controls = threads.adopt(session).await;
        let elapsed = start.elapsed();
        assert_ne!(copy, project);
        assert!(copy.join("README.md").is_file());
        println!(
            "MEASURE {i} {} {}",
            checkout.as_secs_f64() * 1000.,
            elapsed.as_secs_f64() * 1000.
        );
    }
}

#[tokio::test]
async fn busy_view_uses_the_new_run_before_its_first_save() {
    use harness_contracts::{RunPhase, RunState, ThreadEvent};
    let (_home, deps, threads) = test_threads().await;
    let mut thread = deps.store().create("busy", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    let state = RunState {
        phase: RunPhase::Ended,
        plan_revision: 2,
        ..Default::default()
    };
    thread.save_run_state(&state).unwrap();
    thread
        .append(ThreadEvent::Plan {
            plan_revision: Some(2),
            entries: vec!["Unfinished work".into()],
            statuses: vec!["pending".into()],
        })
        .unwrap();
    let controls = threads
        .adopt(ThreadSession::open(deps.clone(), &id).unwrap())
        .await;
    assert_eq!(open_view(&threads, id.clone()).await.unwrap().plan.len(), 1);
    controls.scheduled.store(true, Ordering::SeqCst);
    let held = controls.session.lock().await;
    controls.hub.open_new_run().unwrap();
    let busy = open_view(&threads, id.clone()).await.unwrap();
    assert!(busy.turn_running);
    assert!(
        busy.plan.is_empty(),
        "busy view retained the ended task list"
    );
    assert_eq!(busy.run.phase, RunPhase::Open);
    assert_eq!(busy.run.plan_revision, controls.hub.plan_revision());
    assert_eq!(thread.run_state().unwrap().unwrap().plan_revision, 2);
    drop(held);
    let unlocked = open_view(&threads, id).await.unwrap();
    assert_eq!(busy.plan, unlocked.plan);
    assert_eq!(busy.run, unlocked.run);
}

#[tokio::test]
async fn saved_plan_ahead_invalidates_sidebar_cache_and_notification() {
    use harness_contracts::{RunState, ThreadEvent};
    let (_home, deps, threads) = test_threads().await;
    let mut thread = deps.store().create("plan", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    let mut state = RunState {
        plan_revision: 2,
        ..Default::default()
    };
    thread.save_run_state(&state).unwrap();
    thread
        .append(ThreadEvent::Plan {
            plan_revision: Some(2),
            entries: vec!["Build".into()],
            statuses: vec![],
        })
        .unwrap();
    thread
        .append(ThreadEvent::Card {
            id: "plan".into(),
            plan_revision: Some(2),
            question: "Build?".into(),
            options: vec!["Run it".into()],
            recommended: None,
            steps: vec!["Build".into()],
        })
        .unwrap();
    let entries = thread.replay().unwrap();
    let before = thread_rows(&threads).unwrap().pop().unwrap();
    assert_eq!(before.questions, 1);
    assert!(Notice::of(&before, &entries, 2).card.is_some());
    state.plan_revision = 3;
    thread.save_run_state(&state).unwrap();
    let view = session::stored_view(&deps, &id).unwrap();
    assert!(!view.items.iter().any(|item| matches!(
        item,
        harness_contracts::ThreadItem::Card { answer: None, .. }
    )));
    let after = thread_rows(&threads).unwrap().pop().unwrap();
    assert_eq!(after.questions, 0);
    assert!(after.decisions.is_none());
    assert!(Notice::of(&after, &entries, 2).card.is_none());
}

#[tokio::test]
async fn a_thread_waiting_for_lucas_keeps_its_checkout_from_a_new_thread() {
    use harness_contracts::ThreadEvent;
    let (home, deps, threads) = test_threads().await;
    let project = home.path().join("project");
    std::fs::create_dir(&project).unwrap();
    let git = |args: &[&str]| {
        let status = std::process::Command::new("git")
            .args(args)
            .current_dir(&project)
            .status()
            .unwrap();
        assert!(status.success());
    };
    git(&["init", "-q"]);
    std::fs::write(project.join("README.md"), "readme").unwrap();
    git(&["add", "."]);
    git(&[
        "-c",
        "user.name=Harness",
        "-c",
        "user.email=harness@example.invalid",
        "commit",
        "-q",
        "-m",
        "start",
    ]);
    let folder = project.display().to_string();
    let mut waiting = deps
        .store()
        .create("waiting", "fake", Some(&folder))
        .unwrap();
    assert_eq!(
        threads.admit(None, Some(project.clone())).unwrap(),
        Some(project.clone())
    );
    waiting
        .append(ThreadEvent::Card {
            id: "q".into(),
            plan_revision: None,
            question: "Which layout?".into(),
            options: vec!["A".into(), "B".into()],
            recommended: None,
            steps: vec![],
        })
        .unwrap();
    let copy = threads.admit(None, Some(project.clone())).unwrap().unwrap();
    assert_ne!(copy, project);
    assert!(copy.join("README.md").is_file());
    let id = waiting.meta().id.clone();
    assert_eq!(
        threads.admit(Some(&id), Some(project.clone())).unwrap(),
        Some(project.clone())
    );
}

#[tokio::test]
async fn parallel_sessions_share_a_limit_but_not_controls_or_locks() {
    let (_home, deps, threads) = test_threads().await;
    let open = |title| {
        let thread = deps.store().create(title, "fake", None).unwrap();
        ThreadSession::open(deps.clone(), &thread.meta().id).unwrap()
    };
    let first = threads.adopt(open("one")).await;
    first.scheduled.store(true, Ordering::SeqCst);
    let _held = first.session.lock().await;
    threads.admit(None, None).unwrap();
    let second = threads.adopt(open("two")).await;
    second.scheduled.store(true, Ordering::SeqCst);
    assert!(second.session.try_lock().is_ok());
    assert!(threads.running(&first.id) && threads.running(&second.id));
    assert!(
        threads
            .admit(None, None)
            .unwrap_err()
            .contains("threads.maxParallel")
    );
    threads.admit_existing(&first.id).unwrap();
    first.hub.hold(true);
    assert!(threads.check_hold(&first.id).is_err());
    threads.check_hold(&second.id).unwrap();
    first.scheduled.store(false, Ordering::SeqCst);
    threads.admit(None, None).unwrap();
    assert!(threads.running(&second.id));
}

#[test]
fn first_resume_prompt_carries_worker_reply_messages_and_attachments_in_order() {
    let folder = tempfile::tempdir().unwrap();
    let queues = Queues::new(folder.path());
    for id in ["form", "work", "home"] {
        std::fs::create_dir_all(folder.path().join("threads").join(id)).unwrap();
    }
    let file = MediaFile {
        path: "form.png".into(),
        kind: MediaKind::Image,
        bytes: 42,
    };
    queues
        .push("form", message("Worker answer: leave the database alone."))
        .unwrap();
    queues
        .push(
            "form",
            Queued {
                night: None,
                text: "Use this layout.".into(),
                attachments: vec![file.clone()],
            },
        )
        .unwrap();
    let first = queues.resume("form", "Keep my header.").unwrap();
    assert_eq!(first.len(), 4);
    assert_eq!(first[1].text, "Worker answer: leave the database alone.");
    assert_eq!(first[2].text, "Use this layout.");
    assert_eq!(first[3].text, "Keep my header.");
    assert_eq!(first[2].attachments, [file]);
    assert!(queues.take("form").unwrap().is_empty());
}

#[test]
fn switching_threads_preserves_paused_messages_without_crossing_projects() {
    let folder = tempfile::tempdir().unwrap();
    let queues = Queues::new(folder.path());
    for id in ["form", "work", "home"] {
        std::fs::create_dir_all(folder.path().join("threads").join(id)).unwrap();
    }
    queues
        .push("work", message("Do not publish the report."))
        .unwrap();
    queues.push("home", message("Check the theme.")).unwrap();
    assert_eq!(
        queues.texts("work").unwrap(),
        ["Do not publish the report."]
    );
    let home = queues.resume("home", "").unwrap();
    assert!(home[1].text.ends_with("Check the theme."));
    assert!(home.iter().all(|m| !m.text.contains("report")));
    let work = queues.resume("work", "").unwrap();
    assert!(work[1].text.ends_with("Do not publish the report."));
    queues.acknowledge("work", &work).unwrap();
    assert_eq!(queues.resume("work", "").unwrap().len(), 1);
}

#[tokio::test]
async fn expired_assignment_stays_queued_and_does_not_roll_over_to_tomorrow() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("night", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let controls = threads.activate(&id).await.unwrap();
    let (sent, mut done) = tokio::sync::mpsc::unbounded_channel();
    threads.deps.lock().unwrap().notify = Some(Arc::new(move |_| {
        let _ = sent.send(());
    }));
    let night = super::super::night::Night {
        reserve: 0,
        stop: Some(chrono::Local::now() - chrono::Duration::minutes(1)),
    };
    threads.run_turn_with(controls.clone(), "unsent".into(), vec![], Some(night));
    done.recv().await.unwrap();
    assert!(controls.hub.on_hold());
    assert!(!controls.busy());
    assert!(!controls.running.load(Ordering::SeqCst));
    assert_eq!(threads.queued.texts(&id).unwrap(), ["unsent"]);
    assert_eq!(
        deps.store().run_state(&id).unwrap().unwrap().user_paused,
        Some(true)
    );
}

#[tokio::test]
async fn another_owner_rejects_activation_before_scheduling() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("owned", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let owner = ThreadSession::open_owned(deps, &id).unwrap();
    assert!(threads.activate(&id).await.is_err());
    assert!(threads.controls(&id).is_none());
    owner.close().await;
    assert!(threads.activate(&id).await.is_ok());
}

#[tokio::test]
async fn restart_claims_an_unsent_assignment_once_and_honours_the_original_cutoff() {
    let (_home, deps, threads) = test_threads().await;
    let mut thread = deps.store().create("night", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    thread
        .append(harness_contracts::ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        })
        .unwrap();
    let mut task = message("do not replay yesterday");
    task.night = Some(harness_contracts::WaitingNight {
        reserve: 0,
        stop: Some(1),
    });
    threads.queued.push(&id, task).unwrap();
    drop(thread);
    drop(threads);
    let next = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    let (sent, mut done) = tokio::sync::mpsc::unbounded_channel();
    next.deps.lock().unwrap().notify = Some(Arc::new(move |_| {
        let _ = sent.send(());
    }));
    assert!(next.recover_one(&id).await.unwrap());
    done.recv().await.unwrap();
    assert!(next.controls(&id).unwrap().hub.on_hold());
    assert_eq!(next.queued.texts(&id).unwrap(), ["do not replay yesterday"]);
    assert_eq!(deps.store().entries(&id).unwrap().len(), 1);
    drop(next);
    let reopened = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    assert!(reopened.recover_one(&id).await.is_err());
    assert!(reopened.controls(&id).is_none());
    assert_eq!(
        reopened.queued.texts(&id).unwrap(),
        ["do not replay yesterday"]
    );
}

#[tokio::test]
async fn two_windows_cannot_claim_the_same_saved_message() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("other", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let mut row = message("keep the attachment");
    row.attachments.push(MediaFile {
        path: "a.png".into(),
        kind: MediaKind::Image,
        bytes: 5,
    });
    row.night = Some(harness_contracts::WaitingNight {
        reserve: 0,
        stop: None,
    });
    threads.queued.push(&id, row.clone()).unwrap();
    assert!(!threads.recover_one(&id).await.unwrap());
    assert!(threads.queued.check_idle(&id).is_err());
    assert_eq!(threads.queued.texts(&id).unwrap(), ["keep the attachment"]);
    let a = Queues::new(&deps.home);
    let b = Queues::new(&deps.home);
    let mut results = std::thread::scope(|scope| {
        let first = scope.spawn(|| a.claim_night(&id).unwrap());
        let second = b.claim_night(&id).unwrap();
        [first.join().unwrap(), second].concat()
    });
    assert_eq!(results.pop(), Some(row));
    assert!(results.is_empty());
    assert!(threads.queued.take(&id).unwrap().is_empty());
    let file = deps.home.join("threads").join(&id).join("waiting.json");
    std::fs::write(&file, b"{").unwrap();
    assert!(threads.queued.push(&id, message("lost")).is_err());
    assert_eq!(std::fs::read(&file).unwrap(), b"{");
    assert!(threads.queued.take("../other").is_err());
}

#[tokio::test]
async fn missing_attachment_keeps_the_claim_for_manual_recovery_without_replay() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("recovery", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let mut row = message("review this image");
    row.attachments.push(MediaFile {
        path: "missing.png".into(),
        kind: MediaKind::Image,
        bytes: 15,
    });
    threads.queued.push(&id, row.clone()).unwrap();
    let controls = threads.activate(&id).await.unwrap();
    let (sent, mut done) = tokio::sync::mpsc::unbounded_channel();
    threads.deps.lock().unwrap().notify = Some(Arc::new(move |_| {
        let _ = sent.send(());
    }));
    threads.send_waiting(controls).unwrap();
    done.recv().await.unwrap();
    drop(threads);
    let next = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    let view = open_view(&next, id.clone()).await.unwrap();
    assert_eq!(view.uncertain, Some(vec![row.clone()]));
    assert!(next.queued.claim_pending(&id).unwrap().is_empty());
    assert!(!next.recover_one(&id).await.unwrap());
    next.queued.acknowledge(&id, &[row]).unwrap();
    assert!(next.queued.uncertain(&id).unwrap().is_none());
}

#[tokio::test]
async fn stopped_before_dispatch_puts_the_batch_back_without_a_prompt() {
    let (_home, deps, threads) = test_threads().await;
    let id = deps
        .store()
        .create("stop", "fake", None)
        .unwrap()
        .meta()
        .id
        .clone();
    let controls = threads.activate(&id).await.unwrap();
    let guard = controls.session.lock().await;
    threads.queued.push(&id, message("do not run")).unwrap();
    let (sent, mut done) = tokio::sync::mpsc::unbounded_channel();
    threads.deps.lock().unwrap().notify = Some(Arc::new(move |_| {
        let _ = sent.send(());
    }));
    threads.send_waiting(controls.clone()).unwrap();
    controls.stopped.store(true, Ordering::SeqCst);
    drop(guard);
    done.recv().await.unwrap();
    assert_eq!(threads.queued.texts(&id).unwrap(), ["do not run"]);
    assert!(deps.store().entries(&id).unwrap().is_empty());
    assert!(threads.queued.uncertain(&id).unwrap().is_none());
}
