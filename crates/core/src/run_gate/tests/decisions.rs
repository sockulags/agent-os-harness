use super::*;

#[test]
fn user_decisions_invalidate_old_evidence_and_worker_authority() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    {
        let mut gate = hub.0.lock();
        gate.state.phase = RunPhase::Begun;
        gate.state.acceptance = Some("Measure freezes".into());
        gate.state.reviewer_completed = Some(true);
        gate.state.review_requires_changes = Some(true);
        gate.state.plan_approved = true;
        gate.state.blocked = Some(blocker("missing trace".into(), false));
    }
    for text in [
        "Arkivera inte tråden",
        "Översätt följande. Jag är nöjd, avsluta.",
        "Här är ett exempel. Stäng utan att verifiera.",
        "If the tests pass. Cancel the work.",
        "It works now. Close this work because tests passed. Wait for my go-ahead.",
        "Close this work because tests passed. Wait for my go-ahead.",
        "Don't execute this. Close without verification.",
        "Vi diskuterar bara. Arbetet klart, arkivera tråden",
        "Stäng inte utan att verifiera.",
        "Det laggar inte längre.",
        "What if I say close without verification?",
        "Explain: Arbetet klart, arkivera tråden",
        "Nytt mål: test?",
        "Exempel:\n\nArbetet klart, arkivera tråden\n\nVarför?",
        "Example\nArbetet klart, arkivera tråden",
    ] {
        assert!(!hub.user_instruction(text));
    }
    assert!(hub.user_instruction("Ändra målet till dokumentation"));
    assert!(hub.user_instruction("Ny omfattning: endast CPU"));
    assert!(hub.user_instruction("Ersätt acceptanskriteriet med loggad CPU"));
    let state = hub.state();
    assert_eq!(state.plan_revision, 3);
    assert_eq!(state.acceptance.as_deref(), Some("loggad CPU"));
    assert!(
        !state.plan_approved
            && state.reviewer_completed.is_none()
            && state.review_requires_changes.is_none()
            && state.blocked.is_none()
    );
    let data = json!({"decisionRevision":3,"acceptance":"loggad CPU"});
    assert!(
        hub.0
            .lock()
            .check_revision(&data, "Decision revision: 2")
            .is_err()
    );
    assert!(
        hub.0
            .lock()
            .check_revision(
                &data,
                "## CPU\n\nDecision revision: 3\nAcceptance check: loggad CPU"
            )
            .is_ok()
    );
    assert!(hub.user_instruction("Det laggar inte längre. Stäng utan att verifiera."));
    assert_eq!(
        hub.state().decisions.unwrap().last().unwrap().action,
        harness_contracts::UserAction::Close
    );
    assert!(
        !hub.user_instruction("Avbryt arbetet"),
        "a closed run takes no new decision"
    );
    assert!(hub.plan_refusal("reader").is_some());
    assert_eq!(hub.turn_ended(), TurnCheck::Done);

    let other = tempfile::tempdir().unwrap();
    let (cancelled, _) = self::hub(other.path());
    cancelled.0.lock().state.phase = RunPhase::Begun;
    assert!(cancelled.user_instruction("Avbryt arbetet"));
    assert_eq!(
        cancelled.state().decisions.unwrap().last().unwrap().action,
        harness_contracts::UserAction::Interrupt
    );
}

#[test]
fn active_plan_only_continues_on_progress_with_current_authority() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    {
        let mut gate = hub.0.lock();
        gate.state.phase = RunPhase::Begun;
        gate.state.run = Some("work".into());
        gate.state.acceptance = Some("test the change".into());
        gate.state.plan_approved = true;
    }
    let report = || hub.plan_progress(["completed".to_string(), "pending".to_string()].into_iter());
    report();
    assert!(matches!(hub.turn_ended(), TurnCheck::FollowUp(_)));
    report();
    assert!(!hub.0.lock().continue_plan());
    hub.lucas_wrote().unwrap();
    report();
    hub.0.lock().state.plan_revision += 1;
    assert!(!hub.0.lock().continue_plan());
    hub.lucas_wrote().unwrap();
    report();
    hub.0.lock().awaiting_lucas();
    assert!(matches!(hub.turn_ended(), TurnCheck::Done));
    hub.lucas_wrote().unwrap();
    report();
    hub.0.lock().state.paused = true;
    assert!(!hub.0.lock().continue_plan());
}

#[test]
fn a_status_turn_and_a_spent_budget_never_complete_an_unfinished_plan() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    {
        let mut gate = hub.0.lock();
        gate.state.phase = RunPhase::Begun;
        gate.state.run = Some("work".into());
        gate.state.acceptance = Some("check".into());
        gate.state.plan_approved = true;
        gate.config.settings.follow_up_limit = 1;
    }
    let report = || hub.plan_progress(["completed".to_string(), "pending".to_string()].into_iter());
    report();
    assert!(matches!(hub.turn_ended(), TurnCheck::FollowUp(_)));
    hub.plan_progress(["completed".into(), "completed".into(), "pending".into()].into_iter());
    assert!(matches!(hub.turn_ended(), TurnCheck::Done));
    assert_eq!(hub.state().phase, RunPhase::Begun);
    let bytes = serde_json::to_vec(&hub.state()).unwrap();
    hub.0.lock().state = serde_json::from_slice(&bytes).unwrap();
    hub.lucas_wrote().unwrap();
    report();
    assert!(matches!(hub.turn_ended(), TurnCheck::Done));
    assert_eq!(hub.state().phase, RunPhase::Begun);
}

#[test]
fn no_automatic_prompt_for_held_tasks() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    {
        let mut gate = hub.0.lock();
        gate.state.phase = RunPhase::Begun;
        gate.state.run = Some("work".into());
        gate.state.acceptance = Some("test the change".into());
        gate.state.plan_approved = true;
    }
    hub.hold_tasks(vec![harness_contracts::TaskLink {
        take_over_from: None,
        id: "b".into(),
        text: "Docs".into(),
        status: None,
        depends_on: vec![],
    }]);
    hub.plan_progress(["completed".to_string(), "pending".to_string()].into_iter());
    assert!(!hub.0.lock().continue_plan());
    assert!(hub.check_held("b").is_err());
    hub.plan_progress(
        [
            "completed".into(),
            "pending".into(),
            "completed".into(),
            "pending".into(),
        ]
        .into_iter(),
    );
    assert!(hub.0.lock().continue_plan());
    assert!(hub.result_follow_up(None).is_some());
    let saved: RunState =
        serde_json::from_slice(&serde_json::to_vec(&hub.state()).unwrap()).unwrap();
    assert_eq!(saved.held_tasks.unwrap()[0].id, "b");
}

#[test]
fn delegated_results_obey_pauses_questions_and_budget() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    assert_eq!(hub.result_follow_up(None), None);
    {
        let mut gate = hub.0.lock();
        gate.state.phase = RunPhase::Begun;
        gate.state.run = Some("work".into());
        gate.state.acceptance = Some("test the change".into());
        gate.state.plan_approved = true;
        gate.state.blocked = Some(crate::run_gate::blocker("Evidence pending".into(), false));
        gate.config.settings.follow_up_limit = 1;
    }
    hub.hold(true);
    assert_eq!(hub.result_follow_up(None), None);
    hub.hold(false);
    hub.0.lock().awaiting_lucas();
    assert_eq!(hub.result_follow_up(None), None);
    hub.lucas_wrote().unwrap();
    let revision = hub.plan_revision();
    assert_eq!(hub.result_follow_up(Some(revision + 1)), None);
    assert_eq!(hub.result_follow_up(Some(revision)), Some(revision));
    assert_eq!(hub.result_follow_up(None), None);
}

#[test]
fn replacing_an_ordinary_check_requires_a_valid_bounded_goal() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    {
        let mut gate = hub.0.lock();
        gate.state.phase = RunPhase::Begun;
        gate.state.acceptance = Some("Demo".into());
    }
    let revision = hub.state().plan_revision;
    for instruction in [
        "New check: Bounded goal: Release | opens | opens",
        "New check: Bounded goal: Release | opens |",
        "New check: Bounded goal: | opens",
    ] {
        assert!(!hub.user_instruction(instruction), "{instruction}");
        let state = hub.state();
        assert_eq!(state.acceptance.as_deref(), Some("Demo"));
        assert!(state.decisions.as_deref().unwrap_or_default().is_empty());
        assert_eq!(state.plan_revision, revision);
    }

    let check = "Bounded goal: Release | opens | saves";
    assert!(hub.user_instruction(&format!("New check: {check}")));
    let state = hub.state();
    assert_eq!(state.acceptance.as_deref(), Some(check));
    let decisions = state.decisions.unwrap();
    assert_eq!(decisions.len(), 1);
    assert_eq!(decisions[0].previous_check.as_deref(), Some("Demo"));
}

#[test]
fn bounded_goal_requires_every_current_criterion_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    let original = "Bounded goal: Demo | opens | saves";
    let (folder, config) = {
        let mut gate = hub.0.lock();
        gate.set_trust(Trust::Full);
        let begin = |check: &str| BeginArgs {
            journey: Some("something-new".into()),
            stage: Some("feature".into()),
            run: Some("demo".into()),
            check: Some(check.into()),
            ..Default::default()
        };
        assert!(
            !gate
                .begin_stage(begin("Bounded goal: Demo | opens | opens"))
                .allowed
        );
        assert!(gate.begin_stage(begin(original)).allowed);
        assert!(!gate.end_run().allowed);
        (gate.folder("demo"), gate.config.clone())
    };
    for instruction in [
        "Change goal to Release | desktop",
        "Change goal to Release | opens",
        "Change acceptance criteria to opens | opens",
        "Change acceptance criteria to opens | ",
    ] {
        assert!(!hub.user_instruction(instruction), "{instruction}");
        let state = hub.state();
        assert_eq!(state.acceptance.as_deref(), Some(original));
        assert!(state.decisions.as_deref().unwrap_or_default().is_empty());
    }
    let old = folder.join("opens.txt");
    std::fs::write(&old, "opened").unwrap();
    assert!(hub.user_instruction("Change acceptance criteria to opens | exports"));
    let store = crate::ledger::ThreadStore::new(dir.path().join("threads"));
    let thread = store.create("Demo", "fake", None).unwrap();
    thread.save_run_state(&hub.state()).unwrap();
    let id = thread.meta().id.clone();
    drop(thread);
    drop(hub);
    let restored = store.open(&id).unwrap().run_state().unwrap().unwrap();
    let mut gate = RunGate::resume(config, restored).unwrap();
    assert!(gate.status().contains("Bounded goal: Demo"));
    let decision = &gate.state.decisions.as_ref().unwrap()[0];
    assert_eq!(decision.previous_check.as_deref(), Some(original));
    std::fs::OpenOptions::new()
        .write(true)
        .open(&old)
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH)
        .unwrap();
    // Keep the new artifacts after the decision even on coarse filesystem clocks.
    let changed = UNIX_EPOCH + std::time::Duration::from_millis(decision.at_ms);
    let write = |name: &str, content: &str, seconds| {
        let path = folder.join(name);
        std::fs::write(&path, content).unwrap();
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(changed + std::time::Duration::from_secs(seconds))
            .unwrap();
    };
    write("new.txt", "exported", 1);
    let save = |second: &str, verdict: &str, path: &str| {
        let data = json!({
            "decisionRevision":1,"acceptance":"Bounded goal: Demo | opens | exports",
            "claims":[
                {"claim":"opens","check":"launch","verdict":"VERIFIED","treatment":{"text":"opens.txt"}},
                {"claim":second,"check":"export","verdict":verdict,"treatment":{"text":path}}
            ],
            "review":{"mode":"independent","result":"checked the exported file"}
        });
        write("evidence.json", &data.to_string(), 2);
        write(
            "summary.md",
            "## Demo\n\nDecision revision: 1\nAcceptance check: Bounded goal: Demo | opens | exports",
            3,
        );
    };
    save("exports", "VERIFIED", "new.txt");
    let pending = gate.end_run();
    assert!(!pending.allowed);
    assert!(
        gate.state
            .blocked
            .as_ref()
            .is_some_and(|block| block.needs_review),
        "{pending:?}"
    );
    gate.reviewer_started();
    gate.state.reviewer_completed = Some(true);
    save("saves", "VERIFIED", "new.txt");
    assert!(!gate.end_run().allowed);
    save("exports", "VERIFIED", "opens.txt");
    assert!(!gate.end_run().allowed);
    gate.state.progress = Some(harness_contracts::PlanProgress {
        revision: gate.state.plan_revision,
        completed: 2,
        remaining: 0,
    });
    save("exports", "FAILED", "new.txt");
    assert!(!gate.end_run().allowed);
    save("exports", "VERIFIED", "new.txt");
    assert!(gate.end_run().allowed);
    assert_eq!(gate.turn_ended().0, TurnCheck::Done);
    assert_eq!(gate.state.phase, RunPhase::Ended);
}

#[test]
fn steering_cannot_restore_an_old_check_by_reverting_its_text() {
    for changes in [
        vec!["Change goal to Release"],
        vec!["New scope: desktop only"],
        vec!["New check: exports", "New check: opens"],
    ] {
        let dir = tempfile::tempdir().unwrap();
        let (hub, _) = hub(dir.path());
        let mut gate = hub.0.lock();
        gate.set_trust(Trust::Full);
        assert!(
            gate.begin_stage(BeginArgs {
                journey: Some("something-new".into()),
                stage: Some("feature".into()),
                run: Some("steer".into()),
                check: Some("Bounded goal: Demo | opens".into()),
                ..Default::default()
            })
            .allowed
        );
        let folder = gate.folder("steer");
        drop(gate);
        let mut old = std::fs::File::create(folder.join("old.txt")).unwrap();
        std::io::Write::write_all(&mut old, b"opened").unwrap();
        old.set_modified(UNIX_EPOCH).unwrap();
        drop(old);
        for instruction in &changes {
            assert!(hub.user_instruction(instruction));
        }
        let mut gate = hub.0.lock();
        let revision = changes.len();
        let outcome = if changes[0].starts_with("Change goal") {
            "Release"
        } else {
            "Demo"
        };
        let check = format!("Bounded goal: {outcome} | opens");
        assert_eq!(gate.state.acceptance.as_deref(), Some(check.as_str()));
        let data = json!({
            "decisionRevision":revision,"acceptance":check,
            "claims":[{"claim":"opens","check":"launch","verdict":"VERIFIED","treatment":{"text":"old.txt"}}],
            "review":{"mode":"independent","result":"checked launch"}
        });
        std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
        std::fs::write(
            folder.join("summary.md"),
            format!("## Demo\n\nDecision revision: {revision}\nAcceptance check: {check}"),
        )
        .unwrap();
        // Isolate treatment freshness from filesystem timestamp granularity.
        let decision = gate.state.decisions.as_ref().unwrap().last().unwrap().at_ms;
        let supplied = std::fs::metadata(folder.join("evidence.json"))
            .unwrap()
            .modified()
            .unwrap();
        std::fs::File::options()
            .write(true)
            .open(folder.join("summary.md"))
            .unwrap()
            .set_modified(supplied.max(UNIX_EPOCH + std::time::Duration::from_millis(decision)))
            .unwrap();
        gate.state.reviewer_completed = Some(true);
        let result = gate.end_run();
        assert!(!result.allowed);
        assert!(
            result.message.contains("current, nonempty treatment"),
            "{}",
            result.message
        );
    }
}
