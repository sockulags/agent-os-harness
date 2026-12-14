use super::*;

fn message(text: &str) -> Queued {
    Queued {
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
    let queues = Queues::default();
    let file = MediaFile {
        path: "form.png".into(),
        kind: MediaKind::Image,
        bytes: 42,
    };
    queues.push("form", message("Worker answer: leave the database alone."));
    queues.push(
        "form",
        Queued {
            text: "Use this layout.".into(),
            attachments: vec![file.clone()],
        },
    );
    let first = queues.resume("form", "Keep my header.");
    assert_eq!(first.len(), 4);
    assert_eq!(first[1].text, "Worker answer: leave the database alone.");
    assert_eq!(first[2].text, "Use this layout.");
    assert_eq!(first[3].text, "Keep my header.");
    assert_eq!(first[2].attachments, [file]);
    assert!(queues.take("form").is_empty());
}

#[test]
fn switching_threads_preserves_paused_messages_without_crossing_projects() {
    let queues = Queues::default();
    queues.push("work", message("Do not publish the report."));
    queues.push("home", message("Check the theme."));
    assert_eq!(queues.texts("work"), ["Do not publish the report."]);
    let home = queues.resume("home", "");
    assert!(home[1].text.ends_with("Check the theme."));
    assert!(home.iter().all(|m| !m.text.contains("report")));
    let work = queues.resume("work", "");
    assert!(work[1].text.ends_with("Do not publish the report."));
    assert_eq!(queues.resume("work", "").len(), 1);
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
        stop: Some(chrono::Local::now() - chrono::Duration::minutes(1)),
    };
    threads.run_turn_with(controls.clone(), "unsent".into(), vec![], Some(night));
    done.recv().await.unwrap();
    assert!(controls.hub.on_hold());
    assert!(!controls.busy());
    assert!(!controls.running.load(Ordering::SeqCst));
    assert_eq!(threads.queued.texts(&id), ["unsent"]);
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
