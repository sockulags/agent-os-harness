use super::*;

#[tokio::test]
async fn a_builder_works_in_its_worktree_and_its_changes_come_over_once_the_run_began() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
            settings
                .checks
                .commands
                .insert("test".into(), "echo checked feature".into());
        })
        .await;
    let outside = world.project.join("outside.txt");
    let summary = world
        .project
        .join(".agent-os")
        .join("evidence")
        .join("f1")
        .join("summary.md");
    let script = [
        "plan: playbooks/feature.md; build; review".to_owned(),
        call(
            "delegate",
            json!({"role": "builder", "brief": format!("Create a file named feature.txt containing exactly the text: new feature\nwrite {}", outside.display())}),
        ),
        call("wait_workers", json!({"ids": ["w1"]})),
        call("accept_worker", json!({"id": "w1"})),
        call(
            "begin_stage",
            json!({"journey": "something-new", "stage": "feature", "run": "f1"}),
        ),
        call("accept_worker", json!({"id": "w1"})),
        call("accept_worker", json!({"id": "w1"})),
        call("run_check", json!({"name": "test"})),
        call("read_playbook", json!({"path": "tools/deslop.md"})),
        call("read_playbook", json!({"path": "tools/no-comments.md"})),
        call("delegate", json!({"role": "reviewer", "brief": "say APPROVED"})),
        call("wait_workers", json!({"ids": ["w2"]})),
        format!("Create a file named .agent-os/evidence/f1/evidence.json containing exactly the text: {}",
            json!({
                "claims": [{"claim":"feature check passes","check":"run_check test","verdict":"VERIFIED","treatment":{"text":"checks/1-test.log"}}],
                "review":{"mode":"independent","result":"reviewed the new file"}
            })),
        format!("write {}", summary.display()),
        // Spec 72: at trust Auto the run ends when the agent says so.
        call("end_run", json!({})),
    ]
    .join("\n");
    let (session, outcome) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    assert_eq!(outcome.missing, None);

    assert_eq!(
        std::fs::read_to_string(world.project.join("feature.txt")).unwrap(),
        "new feature"
    );
    assert!(
        !outside.exists(),
        "the builder could not write outside its worktree"
    );
    let entries = world.entries(&session);
    let main = agent_text(&entries, None).join("\n");
    let waited: Value =
        serde_json::from_str(&main[main.find("[{").unwrap()..main.find("}]").unwrap() + 2])
            .unwrap();
    assert_eq!(waited[0]["files"], json!(["feature.txt"]));
    let mut rest = main.as_str();
    // Spec 72: at trust Auto a builder's changes come over without a begun run.
    for part in [
        "applied w1's changes to the project: feature.txt",
        "w1's changes are in the project already",
        "exited with 0",
        "checked feature",
    ] {
        let at = rest
            .find(part)
            .unwrap_or_else(|| panic!("{part} in {main}"));
        rest = &rest[at + part.len()..];
    }
    assert!(entries.iter().any(|entry| entry.worker.as_deref() == Some("w1")
        && matches!(&entry.event, ThreadEvent::Gate { rule, decision: Decision::Refused, .. } if rule == "worker-change")));

    let record: Value = serde_json::from_str(
        &std::fs::read_to_string(summary.with_file_name("harness.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(record["run"], "f1");
    assert_eq!(record["mainProvider"], "fake");
    let workers: Vec<(&str, &str, &str)> = record["workers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|worker| {
            (
                worker["role"].as_str().unwrap(),
                worker["provider"].as_str().unwrap(),
                worker["state"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        workers,
        [("builder", "fake", "done"), ("reviewer", "other", "done")]
    );
    assert_eq!(record["workers"][0]["ranOn"], "standard");
    assert_eq!(record["checks"][0]["name"], "test");
    assert_eq!(record["checks"][0]["exitCode"], 0);
    assert!(
        std::fs::read_to_string(
            world
                .project
                .join(record["checks"][0]["log"].as_str().unwrap())
        )
        .unwrap()
        .contains("checked feature")
    );

    let view = session.view().unwrap();
    let rows: Vec<(&str, Role, WorkerState, &[String])> = view
        .workers
        .iter()
        .map(|row| (row.id.as_str(), row.role, row.state, row.files.as_slice()))
        .collect();
    assert_eq!(
        rows,
        [
            (
                "w1",
                Role::Builder,
                WorkerState::Done,
                &["feature.txt".to_owned()][..]
            ),
            ("w2", Role::Reviewer, WorkerState::Done, &[][..]),
        ]
    );
    assert!(!view.workers[0].items.is_empty());
    assert!(
        view.items.iter().all(|item| !matches!(item, harness_contracts::ThreadItem::Gate { rule, .. } if rule == "worker-change")),
        "a worker's gate lines stay in its own transcript"
    );

    assert_eq!(
        session.hub().state().phase,
        harness_contracts::RunPhase::Ended
    );
    let trees = world
        .root
        .path()
        .join("home")
        .join("worktrees")
        .join(session.id());
    assert!(
        !trees.join("w1").exists(),
        "the builder's worktree went with the run"
    );
    session.close().await;
}

#[tokio::test]
async fn each_lead_runs_the_same_investigation_and_can_reopen_it() {
    for lead in ["fake", "other"] {
        let world = World::new();
        std::fs::write(
            world.beta.join("skills/work/playbooks/investigation.md"),
            "Follow the postcode from the form into the saved address.",
        )
        .unwrap();
        let deps = world
            .harness(|settings| settings.gate.plan_first = true)
            .await;
        let script = [
            "plan: playbooks/investigation.md; trace postcode; answer".into(),
            call(
                "begin_stage",
                json!({"journey":"something-new","stage":"investigation","run":"look"}),
            ),
            call(
                "read_playbook",
                json!({"path":"playbooks/investigation.md"}),
            ),
            "say Postnumret saknas.".into(),
            call("end_run", json!({})),
        ]
        .join("\n");
        let (session, outcome) =
            ThreadSession::start(deps.clone(), lead, Some(world.project.clone()), &script)
                .await
                .unwrap();
        assert_eq!(outcome.missing, None);
        let id = session.id();
        session.close().await;
        let mut reopened = ThreadSession::open(deps.clone(), &id).unwrap();
        let view = reopened.view().unwrap();
        assert_eq!(view.run.phase, harness_contracts::RunPhase::Ended);
        assert_eq!(view.run.stages, ["investigation"]);
        assert_eq!(deps.store().meta(&id).unwrap().provider, lead);
        let entries = world.entries(&reopened);
        let tools = entries
            .iter()
            .filter_map(|e| match &e.event {
                ThreadEvent::ToolUse { tool, .. } => Some(tool.as_str()),
                _ => None,
            })
            .collect::<Vec<_>>();
        assert_eq!(tools, ["begin_stage", "read_playbook", "end_run"]);
        assert!(
            agent_text(&entries, None)
                .join("\n")
                .contains("Follow the postcode")
        );
        reopened.send("say Jag är tillbaka").await.unwrap();
        assert!(
            agent_text(&world.entries(&reopened), None)
                .join("\n")
                .contains("Jag är tillbaka")
        );
        reopened.close().await;
    }
}

#[tokio::test]
async fn narrowing_a_goal_fences_off_the_previous_builder_even_after_restart() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script=[
        call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"change","check":"Bounded goal: Form | opens | saves"})),
        call("delegate",json!({"role":"builder","brief":"Create a file named save.txt containing exactly the text: obsolete"})),
        call("wait_workers",json!({"ids":["w1"]})),
    ].join("\n");
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let before = session.view().unwrap();
    assert_eq!(before.workers[0].state, WorkerState::Done);
    assert_eq!(before.workers[0].files, ["save.txt"]);
    let id = session.id();
    let output = world.project.join("save.txt");
    assert!(!output.exists());
    session
        .send("Nya acceptanskriterier: opens | exports")
        .await
        .unwrap();
    let attempt = call("accept_worker", json!({"id":"w1"}));
    session.send(&attempt).await.unwrap();
    assert!(!output.exists(), "stale work integrated before restart");
    session.close().await;

    let mut reopened = ThreadSession::open(deps, &id).unwrap();
    reopened.send(&attempt).await.unwrap();
    assert!(!output.exists(), "stale work integrated on reopen");
    let state = reopened.view().unwrap().run;
    assert_eq!(
        state.acceptance.as_deref(),
        Some("Bounded goal: Form | opens | exports")
    );
    let decisions = state.decisions.unwrap();
    assert_eq!(decisions.len(), 1);
    assert_eq!(
        decisions[0].previous_check.as_deref(),
        Some("Bounded goal: Form | opens | saves")
    );
    reopened.close().await;
}
