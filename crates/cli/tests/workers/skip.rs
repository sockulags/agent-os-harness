use super::*;

#[tokio::test]
async fn active_builder_checkouts_warn_about_a_shared_contract_until_the_overlap_clears() {
    use harness_contracts::ConflictThread;
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    std::fs::write(world.project.join("inherited.proto"), "already here").unwrap();
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let ids = [
        workers.delegate("builder", "wait").unwrap().id,
        workers.delegate("builder", "wait").unwrap().id,
    ];
    let running = workers
        .wait_until(&ids, Duration::from_secs(10), |rows| {
            rows.iter().all(|r| r.as_ref().unwrap().ran_on.is_some())
        })
        .await;
    assert!(
        running
            .iter()
            .all(|r| r.as_ref().unwrap().state == WorkerState::Running),
        "{running:?}"
    );
    let scan = || {
        harness_core::review::conflicts(workers.conflict_checkouts(
            session.hub().state(),
            ConflictThread {
                id: session.id(),
                title: "Build".into(),
            },
        ))
        .unwrap()
    };
    assert!(scan().is_empty());
    let root = deps.home.join("worktrees").join(session.id());
    for id in &ids {
        std::fs::write(root.join(id).join("shared.proto"), id).unwrap();
    }
    let warnings = scan();
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contract);
    assert_eq!(warnings[0].path, "shared.proto");
    assert_eq!(warnings[0].threads.len(), 2);
    assert_ne!(warnings[0].threads[0].title, warnings[0].threads[1].title);
    assert!(
        warnings[0]
            .threads
            .iter()
            .all(|thread| thread.id == session.id())
    );
    std::fs::remove_file(root.join(&ids[0]).join("shared.proto")).unwrap();
    assert!(scan().is_empty());
    workers.stop_all().await.unwrap();
    session.close().await;
}

#[tokio::test]
async fn skipping_a_named_builder_preserves_its_files_and_only_stops_that_task() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let start = |name: &str| {
        workers
            .delegate_task(
                "builder",
                "wait",
                Some(name.into()),
                None,
                Default::default(),
            )
            .unwrap()
            .id
    };
    let a = start("Exporten");
    let b = start("Importen");
    let ids = [a.clone(), b.clone()];
    let rows = workers
        .wait_until(&ids, Duration::from_secs(30), |rows| {
            rows.iter().all(|r| r.as_ref().unwrap().ran_on.is_some())
        })
        .await;
    assert!(
        rows.iter()
            .all(|r| r.as_ref().unwrap().state == WorkerState::Running),
        "{rows:?}"
    );
    let path = deps
        .home
        .join("worktrees")
        .join(session.id())
        .join(&a)
        .join("export.txt");
    std::fs::write(&path, "unfinished").unwrap();
    assert!(workers.set_aside("Skippa exporten?").is_empty());
    assert!(workers.set_aside("Kan vi skippa exporten").is_empty());
    assert!(workers.set_aside("Skippa inte exporten").is_empty());
    assert_eq!(
        workers.set_aside("Skippa exporten."),
        std::slice::from_ref(&a)
    );
    let rows = workers.wait(&[a]).await;
    assert_eq!(rows[0].as_ref().unwrap().state, WorkerState::Stopped);
    assert!(
        workers
            .all()
            .iter()
            .any(|w| w.id == b && w.state == WorkerState::Running)
    );
    workers.message(&b, "say done").unwrap();
    let other = workers.wait(&[b]).await;
    assert_eq!(other[0].as_ref().unwrap().state, WorkerState::Done);
    workers.run_ended();
    assert_eq!(std::fs::read_to_string(path).unwrap(), "unfinished");
    assert!(!world.project.join("export.txt").exists());
}

#[tokio::test]
async fn side_answer_stays_in_chat_while_builder_continues() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let builder = workers.delegate("builder", "wait").unwrap();
    let before = session.hub().state();
    let id = workers
        .answer_aside("Sidofråga: varför?", &before)
        .unwrap()
        .unwrap();
    let answer = workers.wait(std::slice::from_ref(&id)).await;
    let row = answer[0].as_ref().unwrap();
    assert_eq!(row.state, WorkerState::Done);
    assert!(workers.restart(&id, None).is_err());
    let saved = harness_core::session::stored_view(&deps, &session.id()).unwrap();
    assert!(saved.items.iter().any(|item| matches!(item,harness_contracts::ThreadItem::Aside{worker,answer:Some(_),..} if worker==&id)));
    assert_eq!(session.hub().state().plan_revision, before.plan_revision);
    assert!(
        workers
            .all()
            .iter()
            .any(|w| w.id == builder.id && !w.state.finished())
    );
    workers.stop_all().await.unwrap();
}

#[tokio::test]
async fn quota_refusal_for_an_aside_keeps_the_main_assignment_active() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    workers.set_quota_reserve(10);
    let id = workers
        .answer_aside("Side question: why?", &session.hub().state())
        .unwrap()
        .unwrap();
    let result = workers.wait(&[id]).await;
    assert_eq!(result[0].as_ref().unwrap().state, WorkerState::Failed);
    assert!(!session.hub().on_hold());
}

#[tokio::test]
async fn ordinary_lead_turn_receives_manual_reports_once() {
    for role in ["reviewer", "reader"] {
        let world = World::new();
        let mut deps = world
            .harness(|settings| {
                settings.threads.default_trust = harness_contracts::Trust::Standard;
                settings.roles.reviewer = Some(RoleSetting {
                    provider: Some("other".into()),
                    model: None,
                });
            })
            .await;
        for provider in &mut deps.providers {
            provider.env.insert(
                "FAKE_ACP_SCRIPTS".into(),
                json!([
                    {"contains":"\"report\":\"unique observation","reply":"say inspected"}
                ])
                .to_string(),
            );
        }
        let (mut session, _) =
            ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
                .await
                .unwrap();
        session.watch_inbox(Arc::default(), || false);
        let input = [
            call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"daily","check":"Inspect a file"})),
            call("delegate",json!({"role":role,"brief":"say unique observation"})),
        ].join("\n");
        session.send(&input).await.unwrap();
        session.send("say next").await.unwrap();
        let replies = agent_text(&world.entries(&session), None);
        assert_eq!(
            replies.iter().filter(|s| s.contains("inspected")).count(),
            1,
            "{role}: {replies:?}"
        );
    }
}

#[tokio::test]
async fn delegated_lead_receives_builder_changes_without_replaying_user_input() {
    check_delegated_delivery(false).await;
}

#[tokio::test]
async fn delegated_lead_leaves_a_queued_correction_ahead_of_integration() {
    check_delegated_delivery(true).await;
}

async fn check_delegated_delivery(waiting: bool) {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.threads.default_trust = harness_contracts::Trust::Standard;
        })
        .await;
    deps.providers[0].env.insert(
        "FAKE_ACP_SCRIPTS".into(),
        json!([{"contains":"Delegated results are ready","reply":"say inspected"}]).to_string(),
    );
    let (mut session, _) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
            .await
            .unwrap();
    let input = [
        call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"delegated","check":"Create a file"})),
        call("delegate",json!({"role":"builder","brief":"Create a file named built.txt containing exactly the text: built"})),
    ].join("\n");
    session.watch_inbox(Arc::default(), move || waiting);
    let (send, receipt) = tokio::sync::oneshot::channel();
    session.on_delivery(move || {
        send.send(()).unwrap();
    });
    session.send(&input).await.unwrap();
    receipt.await.unwrap();
    session.workers().wait(&["w1".into()]).await;
    let entries = world.entries(&session);
    let replies = agent_text(&entries, None);
    assert_eq!(
        replies.iter().filter(|s| s.contains("inspected")).count(),
        usize::from(!waiting),
        "{replies:?} {:?}",
        session.workers().all()
    );
    assert_eq!(
        entries
            .iter()
            .filter(|e| matches!(&e.event, ThreadEvent::UserMessage{text,..} if text==&input))
            .count(),
        1
    );
    session.clear_delivery();
    session.watch_inbox(Arc::default(), || false);
    session.send("say follow the correction").await.unwrap();
    let replies = agent_text(&world.entries(&session), None);
    assert_eq!(
        replies.iter().filter(|s| s.contains("inspected")).count(),
        1,
        "{replies:?}"
    );
    assert!(!world.project.join("built.txt").exists());
}
