use super::*;

#[tokio::test]
async fn plain_task_list_replaces_a_graph_but_acp_progress_does_not() {
    check_graph_replacement(call(
        "write_task_list",
        json!({"items":[{"text":"Unrelated"}]}),
    ))
    .await;
}

#[tokio::test]
async fn proposed_plan_replaces_a_graph_but_acp_progress_does_not() {
    check_graph_replacement(call(
        "propose_plan",
        json!({"summary":"New plan","steps":["Unrelated"]}),
    ))
    .await;
}

async fn check_graph_replacement(replacement: String) {
    let world = World::new();
    let deps = world
        .harness(|settings| settings.gate.question_wait_seconds = 0)
        .await;
    let script = [
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"First"},{"id":"b","text":"Next","dependsOn":["a"]}]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"wait","group":"a"}),
        ),
        call("stop_worker", json!({"id":"w1"})),
        call("wait_workers", json!({"ids":["w1"]})),
        "plan: Provider progress".to_owned(),
    ]
    .join("\n");
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.plan[0].text, "First");
    assert_eq!(view.plan[0].status, harness_contracts::StepStatus::Stopped);
    let graph = view.graph.unwrap();
    assert!(graph[0].retry);
    assert_eq!(graph[1].waiting, ["a"]);
    session.send(&replacement).await.unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.plan[0].text, "Unrelated");
    assert!(view.graph.is_none(), "obsolete graph: {:?}", view.graph);
    assert!(!view.workers[0].can_restart);
    let workers = session.workers();
    assert!(workers.restart("w1", None).is_err());
    let reader = workers
        .delegate_task(
            "reader",
            "say independent",
            None,
            Some("b".into()),
            Default::default(),
        )
        .unwrap();
    let rows = workers.wait(&[reader.id]).await;
    assert_eq!(rows[0].as_ref().unwrap().state, WorkerState::Done);
    let id = session.id();
    session.close().await;
    assert!(
        harness_core::session::stored_view(&deps, &id)
            .unwrap()
            .graph
            .is_none()
    );
}

#[tokio::test]
async fn stale_plan_answer_during_replacement_cannot_approve_the_new_card() {
    use harness_core::mcp::ToolHandler;
    use harness_core::session::CardAnswerer;
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.gate.plan_first = true;
            settings.gate.question_wait_seconds = 0;
            settings.threads.default_trust = harness_contracts::Trust::Ask;
        })
        .await;
    let pending = Arc::new(std::sync::Mutex::new(None::<(CardAnswerer, String)>));
    let on_record = Arc::clone(&pending);
    deps.notify = Some(Arc::new(move |_| {
        let answer = on_record.lock().unwrap().take();
        if let Some((cards, id)) = answer {
            cards.answer(&id, "Run it");
        }
    }));
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        &builder_plan("First"),
    )
    .await
    .unwrap();
    let old = world
        .entries(&session)
        .into_iter()
        .find_map(|e| match e.event {
            ThreadEvent::Card { id, .. } => Some(id),
            _ => None,
        })
        .unwrap();
    // Recording the replacement plan precedes dismissal of the old card.
    *pending.lock().unwrap() = Some((session.card_answerer(), old.clone()));
    session
        .hub()
        .call(
            "propose_plan",
            json!({"summary":"Replacement","steps":["Build"]}),
        )
        .await;
    assert!(pending.lock().unwrap().is_none());
    assert!(session.hub().plan_refusal("builder").is_some());
    assert!(!world.entries(&session).iter().any(|e| matches!(&e.event,
        ThreadEvent::CardAnswer { id, answer, .. } if id == &old && answer == "Run it"
    )));
    let thread = session.id();
    session.close().await;
    let resumed = ThreadSession::open(deps, &thread).unwrap();
    resumed.card_answerer().answer(&old, "Run it");
    assert!(resumed.hub().plan_refusal("builder").is_some());
    approve_latest_plan(&world, &resumed);
    resumed.close().await;
}

#[tokio::test]
async fn new_run_handover_omits_the_ended_runs_pending_tasks() {
    use harness_contracts::RunPhase;
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call(
            "begin_stage",
            json!({"journey":"something-new","stage":"feature","run":"first","check":"one report"}),
        ),
        call("write_task_list", json!({"items":["Unfinished work"]})),
        call("end_run", json!({})),
    ]
    .join("\n");
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let id = session.id();
    let ended = session.view().unwrap();
    assert_eq!(ended.run.phase, RunPhase::Ended);
    assert_eq!(ended.plan[0].text, "Unfinished work");
    session.close().await;
    let mut next = ThreadSession::switch_main_agent(deps, &id, "other", None).unwrap();
    assert_eq!(next.hub().state().phase, RunPhase::Ended);
    next.send("say next").await.unwrap();
    let view = next.view().unwrap();
    assert!(view.run.plan_revision > ended.run.plan_revision);
    assert!(view.plan.is_empty());
    let prompts: String = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|file| std::fs::read_to_string(file.unwrap().path()).unwrap())
        .collect();
    assert!(prompts.contains("You take over this thread") && prompts.contains("The thread so far"));
    assert!(
        !prompts.contains("The task list as it stands:"),
        "ended tasks sent to the replacement provider"
    );
    next.close().await;
}

#[tokio::test]
async fn saved_plan_ahead_of_ledger_invalidates_graph_and_worker_blockers() {
    let world = World::new();
    let deps = world
        .harness(|settings| settings.gate.question_wait_seconds = 0)
        .await;
    let tasks = call(
        "write_task_list",
        json!({"items":[
            {"id":"a","text":"First"},{"id":"b","text":"Next","dependsOn":["a"]}
        ]}),
    );
    let script = [
        builder_plan("First"),
        tasks.clone(),
        call(
            "delegate",
            json!({"role":"reader","brief":"wait","group":"a"}),
        ),
        call("stop_worker", json!({"id":"w1"})),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let id = session.id();
    let graph = session.view().unwrap().graph.unwrap();
    assert_eq!(graph[0].owner.as_deref(), Some("w1"));
    assert_eq!(graph[1].waiting, ["a"]);
    session.close().await;
    let thread = deps.store().open(&id).unwrap();
    let mut state = thread.run_state().unwrap().unwrap();
    state.plan_revision += 1;
    thread.save_run_state(&state).unwrap();
    let prompts = || {
        std::fs::read_dir(&world.agent_state)
            .unwrap()
            .map(|file| std::fs::read_to_string(file.unwrap().path()).unwrap())
            .collect::<String>()
    };
    let mut resumed = ThreadSession::switch_main_agent(deps.clone(), &id, "other", None).unwrap();
    resumed.send("say transferred").await.unwrap();
    let sent = prompts();
    assert!(sent.contains("The thread so far"));
    let live = resumed.view().unwrap();
    let stored = harness_core::session::stored_view(&deps, &id).unwrap();
    assert_eq!(
        (
            live.plan.len(),
            stored.plan.len(),
            sent.contains("The task list as it stands:")
        ),
        (0, 0, false),
        "stale tasks in live view, stored view or provider handover"
    );
    let reader = resumed
        .workers()
        .delegate_task(
            "reader",
            "say current",
            None,
            Some("b".into()),
            Default::default(),
        )
        .unwrap();
    let rows = resumed.workers().wait(&[reader.id]).await;
    assert_eq!(rows[0].as_ref().unwrap().report.as_deref(), Some("current"));
    assert!(live.graph.is_none() && stored.graph.is_none());
    resumed.send(&tasks).await.unwrap();
    assert_eq!(resumed.view().unwrap().plan[0].text, "First");
    let graph = resumed.view().unwrap().graph.unwrap();
    assert!(graph[0].owner.is_none() && graph[1].owner.is_none());
    assert_eq!(graph[1].waiting, ["a"]);
    resumed.close().await;
    let mut fresh = ThreadSession::switch_main_agent(deps, &id, "fake", None).unwrap();
    fresh.send("say returned").await.unwrap();
    assert!(prompts().contains("The task list as it stands:\n- [pending] First\n- [blocked] Next"));
    fresh.close().await;
}

#[tokio::test]
async fn interrupted_plan_replacement_cannot_inherit_saved_approval() {
    use harness_core::mcp::ToolHandler;
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.gate.plan_first = true;
            settings.gate.question_wait_seconds = 0;
            settings.threads.default_trust = harness_contracts::Trust::Ask;
        })
        .await;
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        &builder_plan("First"),
    )
    .await
    .unwrap();
    let id = session.id();
    approve_latest_plan(&world, &session);
    session.send("say ready").await.unwrap();
    session.close().await;
    let session = ThreadSession::open(deps.clone(), &id).unwrap();
    assert!(session.hub().state().plan_approved);
    // Record the replacement without reaching the turn's final save.
    session
        .hub()
        .call(
            "propose_plan",
            json!({"summary":"Replacement","steps":["Build"]}),
        )
        .await;
    assert!(session.hub().plan_refusal("builder").is_some());
    session.close().await;
    let mut resumed = ThreadSession::open(deps.clone(), &id).unwrap();
    assert!(
        !resumed.hub().state().plan_approved,
        "replacement inherited saved approval"
    );
    assert!(
        !harness_core::session::stored_view(&deps, &id)
            .unwrap()
            .run
            .plan_approved
    );
    assert!(
        resumed
            .workers()
            .delegate("builder", "say forbidden")
            .is_err()
    );
    assert!(resumed.workers().all().is_empty());
    approve_latest_plan(&world, &resumed);
    resumed.send("say approved").await.unwrap();
    resumed.close().await;
    let reopened = ThreadSession::open(deps, &id).unwrap();
    assert!(reopened.hub().state().plan_approved);
    let worker = reopened
        .workers()
        .delegate("builder", "say current")
        .unwrap();
    let rows = reopened.workers().wait(&[worker.id]).await;
    assert_eq!(rows[0].as_ref().unwrap().report.as_deref(), Some("current"));
    reopened.close().await;
}

#[tokio::test]
async fn closing_or_rejecting_a_plan_never_approves_it_even_after_restart() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.gate.plan_first = true;
            settings.gate.question_wait_seconds = 0;
            settings.threads.default_trust = harness_contracts::Trust::Ask;
        })
        .await;
    let script = call(
        "propose_plan",
        json!({"summary":"Move the field", "steps":["Move it"]}),
    );
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let thread = session.id();
    let card = world
        .entries(&session)
        .into_iter()
        .find_map(|entry| match entry.event {
            ThreadEvent::Card { id, .. } => Some(id),
            _ => None,
        })
        .unwrap();
    session.close().await;
    let mut resumed = ThreadSession::open(deps, &thread).unwrap();
    resumed.card_answerer().dismiss(&card);
    resumed.card_answerer().answer(&card, "Run it");
    assert!(!resumed.view().unwrap().run.plan_approved);
    resumed.send(&script).await.unwrap();
    let next = world
        .entries(&resumed)
        .into_iter()
        .rev()
        .find_map(|entry| match entry.event {
            ThreadEvent::Card { id, .. } => Some(id),
            _ => None,
        })
        .unwrap();
    assert_ne!(card, next);
    let reply = resumed.card_answerer().answer(&next, "Reject plan");
    assert!(
        matches!(reply, Answered::AsMessage(message) if message.contains("Move the field") && message.contains("Reject plan"))
    );
    assert!(!resumed.view().unwrap().run.plan_approved);
    resumed.close().await;
}

#[tokio::test]
async fn spec_71_no_worker_but_a_reader_starts_before_the_user_approves_the_plan() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.gate.plan_first = true;
            settings.gate.question_wait_seconds = 0;
            // Spec 72: plan-first is one of the run rules, which hold at trust Ask me.
            settings.threads.default_trust = harness_contracts::Trust::Ask;
        })
        .await;
    let script = [
        call("delegate", json!({"role": "verifier", "brief": "check it"})),
        call(
            "propose_plan",
            json!({"summary": "Fix the form", "steps": ["Builder: fix it", "Verifier: check it"]}),
        ),
        call("delegate", json!({"role": "reader", "brief": "read it"})),
        call("wait_workers", json!({"ids": ["w1"]})),
    ]
    .join("\n");
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let entries = world.entries(&session);
    let main = agent_text(&entries, None).join("\n");
    assert!(
        main.contains("Propose your plan with propose_plan first"),
        "{main}"
    );
    assert!(main.contains("the plan card stays open"), "{main}");
    let card = entries
        .iter()
        .find_map(|entry| match &entry.event {
            ThreadEvent::Card {
                id,
                steps,
                recommended,
                ..
            } => {
                assert_eq!(steps.len(), 2);
                assert_eq!(recommended.as_deref(), Some("Run it"));
                Some(id.clone())
            }
            _ => None,
        })
        .expect("the plan is a card");
    assert!(
        entries.iter().any(
            |entry| matches!(&entry.event, ThreadEvent::Plan { entries, .. } if entries.len() == 2)
        ),
        "the plan is the task list too"
    );
    assert!(
        entries
            .iter()
            .any(|entry| matches!(&entry.event, ThreadEvent::WorkerQueued { worker, .. } if worker == "w1")),
        "a reader may read before the plan"
    );

    // The user approves after the tool call gave up waiting.
    let _ = session.card_answerer().answer(&card, "Run it");
    let script = [
        call("delegate", json!({"role": "verifier", "brief": "check it"})),
        call("wait_workers", json!({"ids": ["w2"]})),
    ]
    .join("\n");
    session.send(&script).await.unwrap();
    let entries = world.entries(&session);
    assert!(
        entries
            .iter()
            .any(|entry| matches!(&entry.event, ThreadEvent::WorkerQueued { worker, .. } if worker == "w2")),
        "the verifier starts once the plan is approved"
    );
    session.close().await;
}
