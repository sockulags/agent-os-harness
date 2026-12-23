use super::*;

#[tokio::test]
async fn review_cycle_fixes_required_findings_then_continues_without_a_user_message() {
    for (finding, count) in [
        ("P1. Broken save", 2),
        ("P2. Repair in a second turn", 2),
        ("P1. Repair in a linked worktree", 2),
        ("P2. Wrong output", 2),
        ("P1. No progress", 1),
        ("P3. Optional polish", 1),
        ("CHANGES_REQUESTED", 2),
        ("P2. Already fixed before delivery", 2),
    ] {
        let world = World::new();
        let mut deps = world
            .harness(|settings| {
                settings.roles.reviewer = Some(RoleSetting {
                    provider: Some("other".into()),
                    model: None,
                });
            })
            .await;
        let mut verified = json!({
            "claims":[{"claim":"Independent review of the save path","check":"save and reload","verdict":"VERIFIED","treatment":{"text":"result.txt"}}],
            "review":{"mode":"independent","result":"reviewed the corrected save path"}
        });
        let mut pending = verified.clone();
        pending["claims"][0]["verdict"] = json!("INCONCLUSIVE");
        pending["claims"][0]["missing"] = json!("Review pending");
        let linked = finding.contains("linked worktree");
        let other = world.root.path().join("linked checkout");
        let mut correction =
            "Create a file named repaired.txt containing exactly the text: corrected".to_owned();
        if linked {
            assert!(
                std::process::Command::new("git")
                    .current_dir(&world.project)
                    .args(["worktree", "add", "--detach"])
                    .arg(&other)
                    .arg("HEAD")
                    .status()
                    .unwrap()
                    .success()
            );
            std::fs::write(other.join("repaired.txt"), "corrected").unwrap();
            let check = json!(format!("save and reload\nWorktree: {}", other.display()));
            verified["claims"][0]["check"] = check.clone();
            let mut corrected = pending.clone();
            corrected["claims"][0]["check"] = check;
            correction = format!(
                "Create a file named .agent-os/evidence/sync/evidence.json containing exactly the text: {corrected}"
            );
        }
        let finish = format!(
            "Create a file named .agent-os/evidence/sync/result.txt containing exactly the text: passed\nCreate a file named .agent-os/evidence/sync/evidence.json containing exactly the text: {verified}\nCreate a file named .agent-os/evidence/sync/summary.md containing exactly the text: verified\n{}",
            call("end_run", json!({}))
        );
        let stalled = finding.contains("No progress");
        if stalled {
            correction = "say No progress".into();
        }
        let initial = if stalled || linked || finding.contains("second turn") {
            "say I will finish the correction"
        } else {
            correction.as_str()
        };
        deps.providers[0].env.insert(
            "FAKE_ACP_SCRIPTS".into(),
            json!([
                {"contains":"Fix every P1 and P2 finding","reply":initial},
                {"contains":"Finish the outstanding corrections","reply":correction},
                {"contains":"No required fixes remain","reply":finish}
            ])
            .to_string(),
        );
        deps.providers[1].env.insert("FAKE_ACP_SCRIPTS".into(),json!([
            {"contains":"linked checkout","reply":"say P3. Polish after repair"},
            {"contains":"Independently review HEAD","exists":"repaired.txt","reply":"say P3. Polish after repair"},
            {"contains":"Independently review HEAD","reply":format!("say {finding}")}
        ]).to_string());
        let script = call(
            "begin_stage",
            json!({"journey":"something-new","stage":"feature","run":"sync","check":"Save and reload"}),
        );
        let (mut session, _) =
            ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
                .await
                .unwrap();
        std::fs::write(world.project.join("README.md"), "changed").unwrap();
        let folder = world.project.join(".agent-os/evidence/sync");
        std::fs::write(folder.join("result.txt"), "await review").unwrap();
        std::fs::write(folder.join("evidence.json"), pending.to_string()).unwrap();
        std::fs::write(folder.join("summary.md"), "pending").unwrap();
        session.send(&call("end_run", json!({}))).await.unwrap();
        let stale = finding.contains("Already fixed");
        if linked {
            session
                .follow_reviews(&std::sync::atomic::AtomicBool::new(true))
                .await;
            assert!(session.view().unwrap().run.delivered_review.is_none());
        }
        if stale {
            session.workers().wait(&["w1".into()]).await;
            std::fs::write(world.project.join("repaired.txt"), "already fixed").unwrap();
        }
        session
            .follow_reviews(&std::sync::atomic::AtomicBool::new(false))
            .await;
        if stalled {
            session
                .follow_reviews(&std::sync::atomic::AtomicBool::new(false))
                .await;
            let entries = world.entries(&session);
            assert_eq!(entries.iter().filter(|e| e.worker.is_none() && matches!(
                &e.event, ThreadEvent::AgentMessage { text } if text.contains("No progress")
            )).count(), 1);
            let view = session.view().unwrap();
            assert_eq!(view.workers.len(), 1);
            assert_eq!(view.run.review_requires_changes, Some(true));
            session.close().await;
            continue;
        }
        let view = session.view().unwrap();
        assert_eq!(
            view.run.phase,
            harness_contracts::RunPhase::Ended,
            "{finding}: {:?} {:?}",
            view.run.quality_issue,
            view.workers.iter().map(|w| &w.report).collect::<Vec<_>>()
        );
        assert_eq!(view.workers.len(), count);
        if stale {
            assert_eq!(
                std::fs::read_to_string(world.project.join("repaired.txt")).unwrap(),
                "already fixed"
            );
        }
        assert!(
            view.workers
                .iter()
                .all(|worker| worker.role == Role::Reviewer)
        );
        assert_eq!(
            world.project.join("repaired.txt").exists(),
            count == 2 && !linked
        );
        if count == 2 {
            assert_ne!(view.workers[0].id, view.workers[1].id);
            assert!(
                view.workers[1]
                    .report
                    .as_deref()
                    .unwrap()
                    .contains("Polish after repair")
            );
        }
        let user_messages = world
            .entries(&session)
            .iter()
            .filter(|e| matches!(e.event, ThreadEvent::UserMessage { .. }) && e.worker.is_none())
            .count();
        assert_eq!(user_messages, 2);
        session.close().await;
    }
}

#[tokio::test]
async fn review_fixes_stop_after_the_configured_rounds_and_wait_for_the_user() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.gate.review_rounds = 1;
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    deps.providers[0].env.insert(
        "FAKE_ACP_SCRIPTS".into(),
        json!([{"contains":"Fix every P1 and P2 finding","reply":format!(
            "Create a file named repaired.txt containing exactly the text: tried\n{}",
            call("end_run", json!({}))
        )}])
        .to_string(),
    );
    deps.providers[1].env.insert(
        "FAKE_ACP_SCRIPTS".into(),
        json!([{"contains":"Independently review HEAD","reply":"say P1. Still broken"}])
            .to_string(),
    );
    let script = call(
        "begin_stage",
        json!({"journey":"something-new","stage":"feature","run":"sync","check":"Save and reload"}),
    );
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    std::fs::write(world.project.join("README.md"), "changed").unwrap();
    let folder = world.project.join(".agent-os/evidence/sync");
    let pending = json!({
        "claims":[{"claim":"Independent review of the save path","check":"save and reload","verdict":"INCONCLUSIVE","missing":"Review pending","treatment":{"text":"result.txt"}}],
        "review":{"mode":"independent","result":"pending"}
    });
    std::fs::write(folder.join("result.txt"), "await review").unwrap();
    std::fs::write(folder.join("evidence.json"), pending.to_string()).unwrap();
    std::fs::write(folder.join("summary.md"), "pending").unwrap();
    session.send(&call("end_run", json!({}))).await.unwrap();
    session
        .follow_reviews(&std::sync::atomic::AtomicBool::new(false))
        .await;
    let view = session.view().unwrap();
    assert_ne!(view.run.phase, harness_contracts::RunPhase::Ended);
    assert_eq!(view.workers.len(), 2, "{:?}", view.workers);
    assert!(world.project.join("repaired.txt").exists());
    let stopped = world
        .entries(&session)
        .iter()
        .any(|e| matches!(&e.event, ThreadEvent::Gate { rule, .. } if rule == "review-rounds"));
    assert!(stopped);
    session.close().await;
}

#[tokio::test]
async fn an_unclassified_review_cannot_end_a_run_with_verified_claims() {
    for verdict in ["BLOCKED", "INCONCLUSIVE", "No result yet"] {
        let world = World::new();
        let mut deps = world
            .harness(|settings| {
                settings.roles.reviewer = Some(RoleSetting {
                    provider: Some("other".into()),
                    model: None,
                });
            })
            .await;
        deps.providers[1].env.insert(
            "FAKE_ACP_SCRIPTS".into(),
            json!([
                {"contains":"Independently review HEAD","reply":format!("say {verdict}")}
            ])
            .to_string(),
        );
        let begin = call(
            "begin_stage",
            json!({
                "journey":"something-new","stage":"feature","run":"sync","check":"Save and reload"
            }),
        );
        let (mut session, _) =
            ThreadSession::start(deps, "fake", Some(world.project.clone()), &begin)
                .await
                .unwrap();
        std::fs::write(world.project.join("README.md"), "changed").unwrap();
        let folder = world.project.join(".agent-os/evidence/sync");
        std::fs::write(folder.join("result.txt"), "passed").unwrap();
        let report = json!({
            "claims":[{"claim":"Independent review of the save path","check":"save and reload","verdict":"VERIFIED","treatment":{"text":"result.txt"}}],
            "review":{"mode":"independent","result":"reported as approved"}
        });
        std::fs::write(folder.join("evidence.json"), report.to_string()).unwrap();
        std::fs::write(folder.join("summary.md"), "verified").unwrap();
        let end = call("end_run", json!({}));
        session.send(&end).await.unwrap();
        session
            .follow_reviews(&std::sync::atomic::AtomicBool::new(false))
            .await;
        assert_eq!(
            session.view().unwrap().workers[0].report.as_deref(),
            Some(verdict)
        );
        session.send(&end).await.unwrap();
        let view = session.view().unwrap();
        assert_eq!(
            view.run.phase,
            harness_contracts::RunPhase::Begun,
            "{verdict}"
        );
        assert_ne!(view.run.reviewer_completed, Some(true));
        if verdict == "BLOCKED" {
            let unrelated = [
                call(
                    "delegate",
                    json!({"role":"reviewer","brief":"say APPROVED"}),
                ),
                call("wait_workers", json!({"ids":["w2"]})),
                end.clone(),
            ]
            .join("\n");
            session.send(&unrelated).await.unwrap();
            let view = session.view().unwrap();
            assert_eq!(view.workers[1].report.as_deref(), Some("APPROVED"));
            let run = session.view().unwrap().run;
            assert_eq!(run.review_worker.as_deref(), Some("w1"));
            assert_eq!(run.phase, harness_contracts::RunPhase::Begun);
        }
        session.close().await;
    }
}

#[tokio::test]
async fn blocked_review_starts_once_and_survives_restart_without_approval() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    deps.providers[1].env.insert(
        "FAKE_ACP_SCRIPTS".into(),
        json!([
            {"contains":"Versions survive restart","reply":"say APPROVED"}
        ])
        .to_string(),
    );
    let script = call(
        "begin_stage",
        json!({"journey":"something-new","stage":"feature","run":"sync","check":"Versions survive restart"}),
    );
    let (mut session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let id = session.id();
    let folder = world.project.join(".agent-os/evidence/sync");
    std::fs::write(world.project.join("README.md"), "changed").unwrap();
    let mut report = json!({
        "claims":[{"claim":"Independent review has approved the versions","check":"check review",
        "verdict":"INCONCLUSIVE","missing":"No review yet","treatment":{"text":"review.txt"}}],
        "review":{"mode":"self","result":"checked locally"}
    });
    let save = |report: &Value| {
        std::fs::write(folder.join("review.txt"), "observations").unwrap();
        std::fs::write(folder.join("evidence.json"), report.to_string()).unwrap();
        std::fs::write(folder.join("summary.md"), "Version check").unwrap();
    };
    save(&report);
    let message = format!(
        "{}\nsay https://github.com/example/project/pull/106",
        call("end_run", json!({}))
    );
    let outcome = session.send(&message).await.unwrap();
    assert!(
        outcome
            .missing
            .as_deref()
            .is_some_and(|text| text.contains("No review yet")),
        "{:?}",
        outcome.missing
    );
    let status = session
        .workers()
        .wait(&["w1".into()])
        .await
        .remove(0)
        .unwrap();
    assert_eq!(status.role, Role::Reviewer);
    assert_eq!(status.provider, "other");
    assert_eq!(status.state, WorkerState::Done);
    assert_eq!(status.report.as_deref(), Some("APPROVED"));
    let entries = world.entries(&session);
    assert!(!entries.iter().any(|e| matches!(
        e.event,
        ThreadEvent::RunEnded { .. }
            | ThreadEvent::Gate {
                decision: Decision::Refused,
                ..
            }
    )));
    assert_eq!(
        harness_core::sidebar::row(session.view().unwrap().meta, &entries, 0, false, "").status,
        harness_contracts::ThreadStatus::Blocked
    );
    session.close().await;

    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    let view = session.view().unwrap();
    let block = view.run.blocked.unwrap();
    assert_eq!(
        block.pull_request.as_deref(),
        Some("https://github.com/example/project/pull/106")
    );
    assert_eq!(block.review_state, Some(WorkerState::Done));
    assert_ne!(view.run.phase, harness_contracts::RunPhase::Ended);
    assert!(
        session
            .send("say read findings")
            .await
            .unwrap()
            .missing
            .is_some()
    );
    assert!(session.workers().all().is_empty());
    report["claims"][0]["verdict"] = json!("VERIFIED");
    report["review"] = json!({"mode":"independent","result":"checked the restart path"});
    save(&report);
    let outcome = session.send(&call("end_run", json!({}))).await.unwrap();
    assert_eq!(outcome.missing, None);
    assert_eq!(
        session.view().unwrap().run.phase,
        harness_contracts::RunPhase::Ended
    );
    session.close().await;
}
