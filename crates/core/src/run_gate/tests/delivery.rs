use super::*;

fn presentation(root: &Path) -> RunHub {
    let (hub, _) = hub(root);
    hub.set_trust(Trust::Standard);
    let mut gate = hub.0.lock();
    assert!(
        gate.begin_stage(BeginArgs {
            journey: Some("something-new".into()),
            stage: Some("feature".into()),
            run: Some("fs-signe-diagram".into()),
            ..Default::default()
        })
        .allowed
    );
    let folder = gate.folder("fs-signe-diagram");
    let report = json!({
        "claims":[{"claim":"Diagram in browser", "verdict":"INCONCLUSIVE","missing":"Browser unavailable"}],
        "review":{"mode":"independent", "status":"BLOCKED","decision":"BLOCKED"}
    });
    std::fs::write(folder.join("evidence.json"), report.to_string()).unwrap();
    std::fs::write(
        folder.join("summary.md"),
        "Execution receipts\n- Delivery: BLOCKED\n",
    )
    .unwrap();
    drop(gate);
    hub
}

fn show(hub: &RunHub) {
    hub.record(ThreadEvent::Render {
        id: "signe".into(),
        title: "Signe".into(),
        height: 300,
    });
}

#[test]
fn inline_html_and_standalone_files_end_without_claiming_verified_code() {
    for inline in [true, false] {
        let dir = tempfile::tempdir().unwrap();
        let hub = presentation(dir.path());
        if inline {
            show(&hub);
        } else {
            let path = dir.path().join("outputs/signe.html");
            std::fs::create_dir(path.parent().unwrap()).unwrap();
            assert!(matches!(
                hub.0.change(std::slice::from_ref(&path), "write"),
                GateDecision::Allow
            ));
            std::fs::write(&path, "<p>Signe</p>").unwrap();
            let (groups, _) = crate::media::show(
                &[path.display().to_string()],
                dir.path(),
                &Default::default(),
            );
            hub.record(ThreadEvent::Media { groups });
        }
        assert!(!hub.state().edited);
        if !inline {
            assert!(hub.0.lock().end_run().allowed);
        }
        assert_eq!(hub.turn_ended(), TurnCheck::Done);
        assert_eq!(hub.state().phase, RunPhase::Ended);
        assert_ne!(hub.state().verified, Some(true));
        assert!(hub.state().report_digest.is_none());
    }
}

#[test]
fn an_inconclusive_check_needs_only_a_reason_and_never_approves_code() {
    let dir = tempfile::tempdir().unwrap();
    let hub = presentation(dir.path());
    show(&hub);
    hub.0.lock().state.edited = true;
    assert!(
        matches!(hub.turn_ended(),TurnCheck::Blocked(reason) if reason.contains("Browser unavailable"))
    );
    assert_eq!(hub.state().follow_ups, 0);
    assert_ne!(hub.state().verified, Some(true));
}

#[test]
fn presentation_does_not_clear_a_previous_turn_or_pending_review() {
    let dir = tempfile::tempdir().unwrap();
    let hub = presentation(dir.path());
    show(&hub);
    hub.0.lock().lucas_wrote().unwrap();
    assert!(matches!(hub.turn_ended(), TurnCheck::Blocked(_)));
    show(&hub);
    assert!(matches!(hub.turn_ended(), TurnCheck::Blocked(_)));
}

#[test]
fn project_html_is_code_even_when_the_agent_also_shows_it() {
    let dir = tempfile::tempdir().unwrap();
    git(dir.path(), &["init", "-q"]).unwrap();
    let hub = presentation(dir.path());
    let path = dir.path().join("outputs/signe.html");
    std::fs::create_dir(path.parent().unwrap()).unwrap();
    std::fs::write(&path, "<p>change</p>").unwrap();
    show(&hub);
    assert!(!hub.0.lock().end_run().allowed);
    assert_ne!(hub.turn_ended(), TurnCheck::Done);
}

#[test]
fn only_new_non_project_deliverables_skip_registration() {
    let dir = tempfile::tempdir().unwrap();
    let mut gate = gate(dir.path());
    let path = dir.path().join("outputs/signe.html");
    std::fs::create_dir(path.parent().unwrap()).unwrap();
    assert!(
        gate.check_change(std::slice::from_ref(&path), "create")
            .allowed
    );
    assert!(
        !gate
            .check_change(&[path.clone(), dir.path().join("src/lib.rs")], "batch")
            .allowed
    );
    assert!(
        !gate
            .check_change(&[dir.path().join("outputs/run.js")], "script")
            .allowed
    );
    std::fs::write(&path, "existing").unwrap();
    assert!(!gate.check_change(&[path], "overwrite").allowed);
    git(&dir.path().join("outputs"), &["init", "-q"]).unwrap();
    assert!(
        !gate
            .check_change(&[dir.path().join("outputs/page.html")], "nested repo")
            .allowed
    );
}

#[test]
fn a_blocked_agent_os_receipt_cannot_be_promoted_by_a_complete_local_check() {
    let dir = tempfile::tempdir().unwrap();
    let hub = presentation(dir.path());
    let folder = hub.0.lock().folder("fs-signe-diagram");
    std::fs::write(folder.join("page.txt"), "valid").unwrap();
    let report = json!({
        "claims":[{"claim":"page","check":"parse","verdict":"VERIFIED","treatment":{"text":"page.txt"}}],
        "review":{"mode":"self","result":"Review pending"}
    });
    std::fs::write(folder.join("evidence.json"), report.to_string()).unwrap();
    std::fs::write(
        folder.join("summary.md"),
        "Execution receipts\n- Delivery: BLOCKED\n",
    )
    .unwrap();
    assert!(matches!(hub.turn_ended(), TurnCheck::Blocked(_)));
}
