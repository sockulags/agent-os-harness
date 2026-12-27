use super::*;

/// U23 ground truth: the main agent changes a setting, the thread uses it from its next turn,
/// and the user undoes it from the thread.
#[tokio::test]
async fn a_setting_the_main_agent_changes_holds_from_the_next_turn_and_can_be_undone() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    std::fs::create_dir_all(&deps.home).unwrap();
    std::fs::write(
        deps.home.join("settings.json"),
        json!({"agentOs": {"path": world.beta.display().to_string()}}).to_string(),
    )
    .unwrap();
    let begin = call(
        "begin_stage",
        json!({"journey": "something-new", "stage": "feature", "run": "s1"}),
    );
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call(
            "change_setting",
            json!({"key": "mcp.port", "value": 9, "reason": "try"}),
        ),
        call(
            "change_setting",
            json!({"key": "workers.maxParallel", "value": "many", "reason": "try"}),
        ),
        call(
            "change_setting",
            json!({"key": "checks.commands.hello", "value": "echo hello from settings", "reason": "the project's smoke check", "scope": "project"}),
        ),
        begin.clone(),
        call("run_check", json!({"name": "hello"})),
        call("read_settings", json!({})),
    ]
    .join("\n");
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let first = agent_text(&world.entries(&session), None).join("\n");
    assert!(first.contains("`mcp.port` is locked"), "{first}");
    assert!(first.contains("`workers.maxParallel` cannot be"), "{first}");
    assert!(
        first.contains("Change 1: `checks.commands.hello`"),
        "{first}"
    );
    assert!(
        first.contains("no checks are set"),
        "the change waits for the next turn: {first}"
    );
    assert!(
        first.contains(
            r#""fromProjectFile": [
    "checks.commands.hello"
  ]"#
        ),
        "{first}"
    );

    let before = world.entries(&session).len();
    session
        .send(&call("run_check", json!({"name": "hello"})))
        .await
        .unwrap();
    let second = agent_text(&world.entries(&session)[before..], None).join("\n");
    assert!(second.contains("hello from settings"), "{second}");

    let undone =
        harness_core::session::undo_setting(&deps, &session.id(), 1, Some(session.hub())).unwrap();
    assert_eq!(undone.undoes, Some(1));
    let view = session.view().unwrap();
    let lines: Vec<(u64, Option<u64>)> = view
        .items
        .iter()
        .filter_map(|item| match item {
            harness_contracts::ThreadItem::Setting { change, undone_by } => {
                Some((change.id, *undone_by))
            }
            _ => None,
        })
        .collect();
    assert_eq!(lines, [(1, Some(2)), (2, None)]);
    let before = world.entries(&session).len();
    session
        .send(&call("run_check", json!({"name": "hello"})))
        .await
        .unwrap();
    let third = agent_text(&world.entries(&session)[before..], None).join("\n");
    assert!(third.contains("no checks are set"), "{third}");
}

/// U26 ground truth: the resources page samples the main agent, a running worker and Harness,
/// and a stopped main agent comes back on the next message.
#[tokio::test]
async fn resources_sample_the_running_agents_and_a_stopped_main_agent_comes_back() {
    use harness_contracts::ResourceKind;
    use harness_core::resources::{Target, sample};

    let world = World::new();
    let deps = world
        .harness(|settings| settings.workers.wait_seconds = 0)
        .await;
    let script = call("delegate", json!({"role": "reader", "brief": "wait"}));
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers().clone();
    let ids = ["w1".to_owned()];
    workers
        .wait_until(
            &ids,
            Duration::from_secs(60),
            |statuses| matches!(&statuses[0], Ok(status) if status.state == WorkerState::Running),
        )
        .await;

    let main = session.canceller().process().expect("the main agent runs");
    assert_eq!(main.0, "fake");
    let worker = workers.processes();
    assert_eq!(worker.len(), 1);
    assert_eq!((worker[0].0.as_str(), worker[0].1), ("w1", Role::Reader));
    let targets = vec![
        Target::harness(),
        Target {
            kind: ResourceKind::MainAgent,
            pid: main.1,
            provider: Some(main.0.clone()),
            thread: Some(session.id()),
            thread_title: None,
            worker: None,
            role: None,
        },
        Target {
            kind: ResourceKind::Worker,
            pid: worker[0].3,
            provider: Some(worker[0].2.clone()),
            thread: Some(session.id()),
            thread_title: None,
            worker: Some("w1".into()),
            role: Some(Role::Reader),
        },
    ];
    let mut sampler = harness_acp::Sampler::new();
    let resources = sample(&mut sampler, targets, 2);
    let kinds: Vec<ResourceKind> = resources.rows.iter().map(|row| row.kind).collect();
    assert_eq!(
        kinds,
        [
            ResourceKind::Harness,
            ResourceKind::MainAgent,
            ResourceKind::Worker
        ]
    );
    assert!(resources.rows.iter().all(|row| row.memory_bytes > 0));

    workers.stop("w1").unwrap();
    session.canceller().stop_process().await;
    assert_eq!(session.canceller().process(), None);
    session.send("say back again").await.unwrap();
    assert!(session.canceller().process().is_some());
    let text = agent_text(&world.entries(&session), None).join("\n");
    assert!(text.contains("back again"), "{text}");
    session.close().await;
}

#[tokio::test]
async fn the_main_agent_helps_the_user_write_their_preferences_and_gets_them_next_turn() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        call("read_preferences", json!({})),
        call(
            "write_preferences",
            json!({"text": "UI to Claude, backend to Codex."}),
        ),
    ]
    .join("\n");
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let first = agent_text(&world.entries(&session), None).join("\n");
    assert!(first.contains("no preferences written yet"), "{first}");
    assert_eq!(
        harness_core::preferences::read(&deps.home),
        "UI to Claude, backend to Codex."
    );

    // The changed preferences go in front of the next message, once.
    session.send("hello").await.unwrap();
    session.send("again").await.unwrap();
    let prompts: String = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap_or_default())
        .collect();
    assert_eq!(
        prompts.matches("User preferences (preferences.md)").count(),
        1,
        "{prompts}"
    );
    session.close().await;
}

#[tokio::test]
async fn spec_69_the_main_agent_names_its_thread() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = call("set_title", json!({"title": "Fix  lost postcode"}));
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    assert_eq!(
        deps.store().meta(&session.id()).unwrap().title,
        "Fix lost postcode"
    );
    session.close().await;
}
