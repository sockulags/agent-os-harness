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
    hub.lucas_wrote();
    report();
    hub.0.lock().state.plan_revision += 1;
    assert!(!hub.0.lock().continue_plan());
    hub.lucas_wrote();
    report();
    hub.0.lock().awaiting_lucas();
    assert!(matches!(hub.turn_ended(), TurnCheck::Done));
    hub.lucas_wrote();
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
    hub.lucas_wrote();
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
    hub.lucas_wrote();
    let revision = hub.plan_revision();
    assert_eq!(hub.result_follow_up(Some(revision + 1)), None);
    assert_eq!(hub.result_follow_up(Some(revision)), Some(revision));
    assert_eq!(hub.result_follow_up(None), None);
}
