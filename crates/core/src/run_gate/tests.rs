use super::changes::Place;
use super::*;
use serde_json::json;

/// The categories that a Deny would stop this command in.
pub(super) fn categories(
    settings: &GateSettings,
    command: &str,
) -> Vec<harness_contracts::CommandCategory> {
    command_access(settings, &[])
        .into_iter()
        .map(|row| row.category)
        .filter(|category| {
            let rule = GateSettings {
                permissions: [(*category, harness_contracts::CommandPermission::Deny)].into(),
                ..settings.clone()
            };
            denied_category(&rule, command).is_some()
        })
        .collect()
}

/// The user never answers.
struct Silent;

impl Asker for Silent {
    fn ask(&self, _question: String, _options: Vec<String>) -> AskFuture {
        Box::pin(std::future::pending())
    }
}

fn hub(project: &Path) -> (RunHub, Arc<Mutex<Vec<ThreadEvent>>>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let ledger = Arc::clone(&events);
    let record: Recorder = Arc::new(move |event| ledger.lock().unwrap().push(event));
    (RunHub::new(gate(project), record, Arc::new(Silent)), events)
}

#[tokio::test]
async fn manual_hold_blocks_commands_edits_and_reopening_even_at_full_trust() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    hub.set_trust(Trust::Full);
    hub.hold(true);
    assert!(hub.open_new_run().is_err());
    assert!(matches!(
        hub.0.change(&[dir.path().join("a")], "edit"),
        GateDecision::Refuse { .. }
    ));
    assert!(matches!(
        hub.0.clone().command("echo hello".into(), None, None).await,
        GateDecision::Refuse { .. }
    ));
    let saved = serde_json::to_string(&hub.state()).unwrap();
    assert_eq!(
        serde_json::from_str::<RunState>(&saved)
            .unwrap()
            .user_paused,
        Some(true)
    );
    hub.hold(false);
    assert_eq!(
        hub.0.clone().command("echo hello".into(), None, None).await,
        GateDecision::Allow
    );
}

#[tokio::test]
async fn graph_rejects_cycles_before_recording_a_plan() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, events) = hub(dir.path());
    let cycle = json!({"items":[{"id":"a","text":"Build","dependsOn":["b"]},{"id":"b","text":"Check","dependsOn":["a"]}]});
    assert!(hub.call("write_task_list", cycle).await.is_error);
    assert!(!events.lock().unwrap().iter().any(|event| matches!(
        event,
        ThreadEvent::Plan { .. } | ThreadEvent::TaskLinks { .. }
    )));
    let valid =
        json!({"items":[{"id":"a","text":"Build"},{"id":"b","text":"Check","dependsOn":["a"]}]});
    assert!(!hub.call("write_task_list", valid).await.is_error);
    let events = events.lock().unwrap();
    let mut plans = events.iter().filter_map(|event| match event {
        ThreadEvent::Plan { entries, .. } => Some(entries),
        _ => None,
    });
    assert_eq!(plans.next().unwrap().len(), 2);
    assert!(plans.next().is_none());
}

#[tokio::test]
async fn harness_own_task_list_lets_a_run_begin_and_shows_in_the_thread() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, events) = hub(dir.path());
    let begin = json!({"journey": "something-new", "stage": "feature", "run": "add-thing"});
    assert!(hub.call("begin_stage", begin.clone()).await.is_error);

    let items = json!({"items": ["playbooks/feature.md", "build it"]});
    assert!(!hub.call("write_task_list", items).await.is_error);
    let begun = hub.call("begin_stage", begin).await;
    assert!(!begun.is_error, "{}", begun.text);
    assert!(events.lock().unwrap().iter().any(|event| matches!(
        event,
        ThreadEvent::Plan { entries, .. } if entries.len() == 2
    )));
}

#[test]
fn replay_requires_matching_plan_card_and_saved_revision() {
    let saved = RunState {
        plan_approved: true,
        plan_revision: 1,
        ..Default::default()
    };
    let mut legacy = serde_json::to_value(&saved).unwrap();
    legacy.as_object_mut().unwrap().remove("planRevision");
    let mut legacy: RunState = serde_json::from_value(legacy).unwrap();
    RunGate::replay_plan(&mut legacy, &[]);
    assert!(!legacy.plan_approved);

    let entry = |seq, event| LedgerEntry {
        seq,
        at: String::new(),
        worker: None,
        event,
    };
    let plan = |revision| ThreadEvent::Plan {
        plan_revision: Some(revision),
        entries: vec!["Build".into()],
        statuses: vec![],
    };
    let mut events = vec![
        entry(1, plan(1)),
        entry(
            2,
            ThreadEvent::Card {
                plan_revision: Some(1),
                id: "first".into(),
                question: "Build?".into(),
                options: vec![PLAN_RUN.into()],
                recommended: None,
                steps: vec!["Build".into()],
                approval: None,
                set: None,
            },
        ),
        entry(
            3,
            ThreadEvent::CardAnswer {
                id: "first".into(),
                answer: PLAN_RUN.into(),
                auto: false,
            },
        ),
    ];
    let mut state = saved.clone();
    RunGate::replay_plan(&mut state, &events);
    assert!(state.plan_approved);
    events.push(entry(4, plan(2)));
    assert_eq!(RunGate::replay_plan(&mut state, &events), None);
    assert!(!state.plan_approved);
    assert_eq!(state.plan_revision, 2);
    let mut ahead = RunState {
        plan_revision: 3,
        ..saved
    };
    assert_eq!(RunGate::replay_plan(&mut ahead, &events), None);
    assert!(!ahead.plan_approved);
    assert_eq!(ahead.plan_revision, 3);
}

#[tokio::test]
async fn stale_plan_answer_cannot_approve_a_replacement_while_waiting() {
    struct Questions(tokio::sync::mpsc::UnboundedSender<tokio::sync::oneshot::Sender<String>>);
    impl Asker for Questions {
        fn ask(&self, _: String, _: Vec<String>) -> AskFuture {
            let (send, receive) = tokio::sync::oneshot::channel();
            self.0.send(send).unwrap();
            Box::pin(async move { receive.await.unwrap() })
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (send, mut questions) = tokio::sync::mpsc::unbounded_channel();
    let hub = RunHub::new(
        gate(dir.path()),
        Arc::new(|_| {}),
        Arc::new(Questions(send)),
    );
    let propose = || tokio::spawn(hub.call("propose_plan", json!({"steps":["Build"]})));
    let first = propose();
    let old = questions.recv().await.unwrap();
    let second = propose();
    let current = questions.recv().await.unwrap();
    old.send(PLAN_RUN.into()).unwrap();
    let reply = first.await.unwrap();
    assert!(!hub.state().plan_approved, "{}", reply.text);
    assert!(reply.text.contains("not approved"), "{}", reply.text);
    current.send(PLAN_RUN.into()).unwrap();
    assert!(second.await.unwrap().text.contains("The user approved"));
    assert!(hub.state().plan_approved);
}

#[tokio::test]
async fn dismissal_does_not_count_as_a_plan_approval_while_the_tool_waits() {
    struct Close;
    impl Asker for Close {
        fn ask(&self, _: String, _: Vec<String>) -> AskFuture {
            Box::pin(async { crate::session::DISMISSED.to_owned() })
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let hub = RunHub::new(gate(dir.path()), Arc::new(|_| {}), Arc::new(Close));
    let reply = hub
        .call("propose_plan", json!({"steps": ["Change the form"]}))
        .await;
    assert!(reply.text.contains("not approved"), "{}", reply.text);
    assert!(!hub.state().plan_approved);
}

#[tokio::test]
async fn an_unanswered_question_tells_the_agent_to_end_its_turn() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    hub.set_settings(GateSettings {
        question_wait_seconds: 0,
        ..GateSettings::default()
    })
    .unwrap();
    let reply = hub
        .call(
            "ask_user",
            json!({"question": "a or b?", "options": ["a", "b"]}),
        )
        .await;
    assert_eq!(reply.text, LATE_ANSWER);
}

#[tokio::test]
async fn a_turn_that_waits_for_user_is_not_chased() {
    let dir = tempfile::tempdir().unwrap();
    let (hub, _) = hub(dir.path());
    hub.set_settings(GateSettings {
        question_wait_seconds: 0,
        ..GateSettings::default()
    })
    .unwrap();
    let items = json!({"items": ["playbooks/feature.md", "build it"]});
    hub.call("write_task_list", items).await;
    let begin = json!({"journey": "something-new", "stage": "feature", "run": "add-thing"});
    assert!(!hub.call("begin_stage", begin).await.is_error);
    let code = dir.path().join("src.txt");
    assert!(hub.0.lock().check_change(&[code], "write src.txt").allowed);

    hub.call(
        "ask_user",
        json!({"question": "a or b?", "options": ["a", "b"]}),
    )
    .await;
    assert_eq!(hub.turn_ended(), TurnCheck::Done);
    hub.user_wrote().unwrap();
    assert!(matches!(hub.turn_ended(), TurnCheck::FollowUp(_)));
}

mod decisions;
mod permissions;

pub(super) fn gate(project: &Path) -> RunGate {
    let work = project.join("beta-work");
    std::fs::create_dir_all(work.join("playbooks")).unwrap();
    std::fs::write(work.join("playbooks").join("feature.md"), "# feature").unwrap();
    RunGate::open(RunConfig {
        project: project.to_path_buf(),
        work_skill: work,
        settings: GateSettings::default(),
        trust: Trust::Ask,
        home: Default::default(),
    })
    .unwrap()
}

#[test]
fn a_commit_or_deletion_after_capture_invalidates_the_report_even_if_rewritten() {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path();
    let commit = || {
        git(project, &["add", "-A"]).unwrap();
        git(
            project,
            &[
                "-c",
                "user.name=Harness",
                "-c",
                "user.email=harness@localhost",
                "commit",
                "-qm",
                "snapshot",
            ],
        )
        .unwrap();
    };
    git(project, &["init", "-q"]).unwrap();
    std::fs::write(project.join(".gitignore"), "beta-work/\n").unwrap();
    let file = project.join("a file.txt");
    std::fs::write(&file, "first").unwrap();
    commit();
    let mut gate = gate(project);
    gate.set_trust(Trust::Standard);
    assert!(
        gate.begin_stage(BeginArgs {
            journey: Some("something-new".into()),
            stage: Some("feature".into()),
            run: Some("revision".into()),
            ..BeginArgs::default()
        })
        .allowed
    );
    let folder = gate.folder("revision");
    let output = folder.join("actual.txt");
    let summary = folder.join("summary.md");
    let capture = || {
        let head = git(project, &["rev-parse", "HEAD"]).unwrap();
        let stamp = beta_stamp(project, Some(head.trim())).unwrap();
        let data = json!({
            "claims": [{"claim": "updated", "check": "inspect file", "verdict": "VERIFIED",
                "treatment":{"text":"actual.txt"}}],
            "review":{"mode":"self", "result":"checked neighboring files"}
        });
        std::fs::write(&output, "check result").unwrap();
        std::fs::write(folder.join("evidence.json"), data.to_string()).unwrap();
        let text = format!("Result\r\n<!-- agent-os-evidence: {stamp} -->\r\n");
        std::fs::write(&summary, &text).unwrap();
        text
    };
    std::fs::write(&file, "second").unwrap();
    let before_commit = capture();
    assert!(gate.end_run().allowed);
    commit();
    std::fs::write(&summary, before_commit).unwrap();
    assert!(!gate.end_run().allowed);
    let before_delete = capture();
    assert!(before_delete.contains(" e3b0c44298fc -->"));
    assert!(gate.end_run().allowed);
    std::fs::remove_file(&file).unwrap();
    std::fs::write(&summary, before_delete).unwrap();
    assert!(!gate.end_run().allowed);
    std::fs::write(&summary, "A fresh timestamp alone").unwrap();
    assert!(!gate.end_run().allowed);
    capture();
    assert!(gate.end_run().allowed);
    std::fs::File::options()
        .write(true)
        .open(output)
        .unwrap()
        .set_modified(UNIX_EPOCH)
        .unwrap();
    assert!(!gate.end_run().allowed);
}

mod delivery;
mod evidence;

#[test]
fn default_patterns_catch_merges_deploys_and_deletes_but_not_reads() {
    let dir = tempfile::tempdir().unwrap();
    let gate = gate(dir.path());
    for risky in [
        "git merge main",
        "gh pr merge 4 --squash",
        "git push --force origin main",
        "git push -f",
        "npm publish",
        "rm -rf build",
        "Remove-Item -Recurse dist",
        "psql -c 'DROP TABLE users'",
        "gh issue comment 3 -b hi",
        "curl -X POST https://example.test/hook",
        "cd app && npm publish",
        "pnpm test; pnpm run deploy",
        "bash -lc 'git push --force origin main'",
        "bash -lc git merge main",
        "pwsh -Command gh pr merge 4",
        "NPM_TOKEN=x npm publish",
        "git -C ../my-store merge main",
        "gh release create v1.0.0",
        "vercel deploy --prod",
        "kubectl apply -f deploy.yaml",
        "mail -s hi someone@example.test",
    ] {
        assert!(gate.confirmation_for(risky).is_some(), "{risky}");
    }
    // Rev 6: a risky word in an argument is not a risky command.
    for plain in [
        "git status",
        "git push origin agent/x",
        "cargo test",
        "rm notes.txt",
        "cargo build --release",
        "cargo test --release",
        "dotnet publish -c Release",
        "dotnet build -c Release",
        "git log --grep=release",
        "git log --oneline -- docs/releasing.md",
        "rg -n \"mail\" src",
        "grep -rn deploy docs",
        "sed -n 1,80p docs/releasing.md",
        "gh pr view 12",
        "gh api repos/o/r/pulls/12",
        "git merge-base main HEAD",
        "cat .github/workflows/release.yml",
    ] {
        assert!(gate.confirmation_for(plain).is_none(), "{plain}");
    }
}

#[test]
fn a_bad_pattern_is_a_settings_error() {
    let dir = tempfile::tempdir().unwrap();
    let settings = GateSettings {
        confirm_patterns: vec!["(".into()],
        ..GateSettings::default()
    };
    let error = RunGate::open(RunConfig {
        project: dir.path().to_path_buf(),
        work_skill: dir.path().to_path_buf(),
        settings,
        trust: Default::default(),
        home: Default::default(),
    })
    .err()
    .unwrap();
    assert!(error.contains("gate.confirmPatterns"));
}

#[test]
fn begin_checks_journey_stage_and_name_in_the_betas_order() {
    let dir = tempfile::tempdir().unwrap();
    let mut gate = gate(dir.path());
    gate.task_list_written();
    let begin = |journey: &str, stage: &str, run: &str| BeginArgs {
        journey: Some(journey.into()),
        stage: Some(stage.into()),
        run: Some(run.into()),
        baseline: None,
        check: None,
    };
    let refused = |outcome: Outcome| {
        assert!(!outcome.allowed);
        outcome.message
    };
    assert!(refused(gate.begin_stage(begin("nope", "feature", "a"))).contains("does not exist"));
    assert!(
        refused(gate.begin_stage(begin("something-new", "../feature", "a")))
            .contains("has no playbook file")
    );
    assert!(
        refused(gate.begin_stage(begin("it-is-broken", "feature", "a")))
            .contains("is not part of the journey")
    );
    assert!(
        refused(gate.begin_stage(begin("something-new", "feature", "Bad Name")))
            .contains("lower case")
    );
    assert!(gate.begin_stage(begin("none", "feature", "ok")).allowed);
}

#[test]
fn places_split_evidence_plans_code_and_outside() {
    let dir = tempfile::tempdir().unwrap();
    let gate = gate(dir.path());
    assert_eq!(
        gate.place(Path::new(".agent-os/evidence/r/a.md")),
        Place::Evidence
    );
    assert_eq!(gate.place(Path::new("intents/x/plan.md")), Place::Plan);
    assert_eq!(gate.place(Path::new("CLAUDE.md")), Place::Plan);
    assert_eq!(gate.place(Path::new("src/main.rs")), Place::Code);
    assert_eq!(
        gate.place(Path::new(".agent-os/evidence/../../src/main.rs")),
        Place::Code
    );
    let outside = tempfile::tempdir().unwrap();
    assert_eq!(gate.place(&outside.path().join("x")), Place::Outside);
}
