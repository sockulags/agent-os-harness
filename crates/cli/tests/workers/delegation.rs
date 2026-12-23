use super::*;

#[tokio::test]
async fn a_reader_gets_the_beta_rules_and_reports_back() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: Some("other".into()),
                model: Some("strong".into()),
            });
        })
        .await;
    let script = [
        call(
            "delegate",
            json!({"role": "reader", "brief": "which model\nsay found three callers", "title": "Find who calls it", "group": " "}),
        ),
        call("wait_workers", json!({"ids": ["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    let entries = world.entries(&session);
    let main = agent_text(&entries, None).join("\n");
    assert!(main.contains(r#""id":"w1""#), "{main}");
    // The fake streams its steps as chunks of one message, so the answers run together.
    let waited: Value =
        serde_json::from_str(&main[main.find("[{").expect("wait_workers answered")..]).unwrap();
    assert_eq!(waited[0]["state"], "done");
    assert_eq!(waited[0]["provider"], "other");
    assert_eq!(waited[0]["report"], "model: strongfound three callers");

    let worker = agent_text(&entries, Some("w1"));
    assert_eq!(worker, ["model: strongfound three callers"]);
    // Spec 59: the title reaches the ledger; a blank group is no group.
    assert!(entries.iter().any(|entry| matches!(
        &entry.event,
        ThreadEvent::WorkerQueued { title: Some(title), group: None, .. } if title == "Find who calls it"
    )));
    assert!(entries.iter().any(|entry| matches!(
        &entry.event,
        ThreadEvent::WorkerStarted { worker, provider, model, model_set: true, .. }
            if worker == "w1" && provider == "other" && model.as_deref() == Some("strong")
    )));
    assert!(entries.iter().any(|entry| entry.worker.is_none()
        && matches!(
            &entry.event,
            ThreadEvent::WorkerFinished {
                state: WorkerState::Done,
                ..
            }
        )));

    let prompts: String = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|file| std::fs::read_to_string(file.unwrap().path()).unwrap())
        .collect();
    assert!(prompts.contains(WORKER_RULES), "the worker got worker.md");
    assert!(
        prompts.contains("# reader"),
        "the worker got its role's file"
    );
    session.close().await;
}

#[tokio::test]
async fn the_worker_gate_refuses_what_worker_md_forbids() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            // As the beta's worker.md has it: a worker asks no one.
            settings.gate.worker_questions = false;
            settings.roles.reader = Some(RoleSetting {
                provider: None,
                model: Some("no-such-model".into()),
            });
        })
        .await;
    let note = world.project.join("note.txt");
    let evidence = world.project.join(".agent-os/evidence/r1/checked.txt");
    let other = world.project.join(".agent-os/evidence/r10/checked.txt");
    let ask = call("ask_user", json!({"question": "ok?"}));
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call(
            "begin_stage",
            json!({"journey":"something-new","stage":"feature","run":"r1","check":"verify files"}),
        ),
        call(
            "delegate",
            json!({"role": "reader", "brief": format!("write {}\nrun git push origin main\nrun cargo test\n{ask}\nwhich model", note.display())}),
        ),
        call(
            "delegate",
            json!({"role": "verifier", "brief": format!("write {}\nwrite {}\nwrite {}", evidence.display(), other.display(), note.display())}),
        ),
        call("wait_workers", json!({"ids": ["w1", "w2"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    assert!(!note.exists(), "no worker wrote to the project root");
    assert!(!other.exists(), "the verifier cannot write to another run");
    assert!(evidence.exists(), "the verifier wrote its evidence");
    let entries = world.entries(&session);
    let reader = agent_text(&entries, Some("w1")).join("");
    let expected = [
        "permission refused", // the reader's write
        "permission refused", // the push
        "ran: cargo test",
        "Never show a person a question",
        "model: standard", // an unknown model leaves the default
    ];
    let mut rest = reader.as_str();
    for part in expected {
        let at = rest
            .find(part)
            .unwrap_or_else(|| panic!("{part} in {reader}"));
        rest = &rest[at + part.len()..];
    }
    // The two workers run at once, so only each worker's own order is fixed.
    let mut refused: Vec<(&str, &str)> = entries
        .iter()
        .filter_map(|entry| match &entry.event {
            ThreadEvent::Gate {
                rule,
                decision: Decision::Refused,
                ..
            } => Some((entry.worker.as_deref().unwrap_or("main"), rule.as_str())),
            _ => None,
        })
        .collect();
    refused.sort_by_key(|(worker, _)| *worker);
    assert_eq!(
        refused,
        [
            ("w1", "worker-change"),
            ("w1", "worker-never"),
            ("w1", "worker-question"),
            ("w2", "worker-change"),
            ("w2", "worker-change"),
        ]
    );
    assert!(entries.iter().any(|entry| matches!(
        &entry.event,
        ThreadEvent::WorkerStarted { worker, model, model_set: false, .. }
            if worker == "w1" && model.as_deref() == Some("standard")
    )));
    assert!(
        !entries
            .iter()
            .any(|entry| matches!(&entry.event, ThreadEvent::Card { .. })),
        "a worker never reaches The user"
    );
    session.close().await;
}

#[tokio::test]
async fn a_workers_question_reaches_the_user_on_a_card_that_names_the_worker() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.gate.question_wait_seconds = 0;
        })
        .await;
    let ask = call(
        "ask_user",
        json!({"question": "Which branch?", "options": ["main", "feat"]}),
    );
    let script = [
        call("delegate", json!({"role": "reader", "brief": ask})),
        call("wait_workers", json!({"ids": ["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    let entries = world.entries(&session);
    assert!(entries.iter().any(|entry| matches!(
        &entry.event,
        ThreadEvent::Card { question, options, .. }
            if question == "The reader (w1) asks: Which branch?" && options.len() == 2
    )));
    let reader = agent_text(&entries, Some("w1")).join("");
    assert!(reader.contains("The user has not answered yet"), "{reader}");
    let card = entries
        .iter()
        .find_map(|entry| match &entry.event {
            ThreadEvent::Card { id, .. } => Some(id),
            _ => None,
        })
        .unwrap();
    let reply = session.card_answerer().answer(card, "feat");
    assert!(matches!(reply, Answered::AsMessage(message)
        if message.contains("The reader (w1) asks: Which branch?") && message.contains("feat")));
    // A second click must not send the answer twice.
    assert_eq!(
        session.card_answerer().answer(card, "main"),
        Answered::Delivered
    );
    let count = world
        .entries(&session)
        .iter()
        .filter(|entry| matches!(&entry.event, ThreadEvent::CardAnswer { id, .. } if id == card))
        .count();
    assert_eq!(count, 1);
    session.close().await;
}

#[tokio::test]
async fn delegate_refuses_what_it_cannot_start() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.judge = Some(RoleSetting {
                provider: Some("missing".into()),
                model: None,
            });
        })
        .await;
    let script = [
        call("delegate", json!({"role": "coordinator", "brief": "x"})),
        call("delegate", json!({"role": "judge", "brief": "x"})),
        call("delegate", json!({"role": "reader", "brief": " "})),
        call("wait_workers", json!({"ids": ["w9"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let main = agent_text(&world.entries(&session), None).join("\n");
    assert!(main.contains("no role named `coordinator`"), "{main}");

    assert!(
        main.contains("roles.judge names the provider `missing`"),
        "{main}"
    );
    assert!(main.contains("the brief is empty"), "{main}");
    assert!(main.contains("no worker `w9` in this run"), "{main}");
    session.close().await;
}

#[tokio::test]
async fn workers_beyond_the_limit_queue_and_a_stopped_one_reads_stopped() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            settings.workers.wait_seconds = 0;
        })
        .await;
    let script = [
        call("delegate", json!({"role": "reader", "brief": "wait"})),
        call("delegate", json!({"role": "reader", "brief": "wait"})),
        call("wait_workers", json!({"ids": ["w1", "w2"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    let ids = ["w1".to_owned(), "w2".to_owned()];
    let workers = session.workers().clone();
    let states = |statuses: &[Result<harness_contracts::WorkerStatus, String>]| {
        statuses
            .iter()
            .map(|status| status.as_ref().unwrap().state)
            .collect::<Vec<_>>()
    };
    let running = workers
        .wait_until(&ids, Duration::from_secs(60), |statuses| {
            states(statuses).contains(&WorkerState::Running)
        })
        .await;
    let mut now = states(&running);
    now.sort_by_key(|state| format!("{state:?}"));
    assert_eq!(now, [WorkerState::Queued, WorkerState::Running]);

    workers.stop("w1").unwrap();
    workers.stop("w2").unwrap();
    let ended = workers
        .wait_until(&ids, Duration::from_secs(60), |statuses| {
            states(statuses).iter().all(|state| state.finished())
        })
        .await;
    assert_eq!(states(&ended), [WorkerState::Stopped, WorkerState::Stopped]);
    session.close().await;
}

#[tokio::test]
async fn a_reopened_thread_stops_workers_harness_lost_and_numbers_new_ones_after_them() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let project = world.project.to_string_lossy().into_owned();
    let mut thread = deps.store().create("t", "fake", Some(&project)).unwrap();
    thread
        .append(ThreadEvent::WorkerQueued {
            retry_of: None,
            routing_reason: None,
            worker: "w1".into(),
            role: Role::Reader,
            provider: "fake".into(),
            title: None,
            group: None,
        })
        .unwrap();
    let id = thread.meta().id.clone();
    drop(thread);

    let session = ThreadSession::open(deps.clone(), &id).unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.workers.len(), 1);
    assert_eq!(view.workers[0].state, WorkerState::Stopped);
    let next = session.workers().delegate("reader", "say hi").unwrap();
    assert_eq!(next.id, "w2");
    session.workers().stop("w2").unwrap();
    session.close().await;
}
