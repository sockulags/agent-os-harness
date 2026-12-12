//! U14 ground truth: the fake agent as main agent delegating to fake workers.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use harness_contracts::{
    AgentOsSettings, CapabilityMatrix, CheckId, CheckResult, CheckStatus, Decision, ExtraMcpServer,
    LedgerEntry, McpTarget, ModelOption, ProviderDefinition, ProviderPicker, ProviderReport,
    ProviderStatus, Role, RoleSetting, Settings, ThreadEvent, WorkerState,
};
use harness_core::ledger::ThreadStore;
use harness_core::mcp::McpServer;
use harness_core::session::{Answered, SessionDeps, ThreadSession};
use serde_json::{Value, json};

fn fake(id: &str, state: &Path) -> ProviderDefinition {
    ProviderDefinition {
        id: id.into(),
        command: env!("CARGO_BIN_EXE_harness-fake-agent").into(),
        args: Vec::new(),
        env: [("FAKE_ACP_STATE".to_owned(), state.display().to_string())]
            .into_iter()
            .collect(),
        login_hint: None,
    }
}

fn ready(provider: &str) -> ProviderReport {
    ProviderReport {
        provider: provider.into(),
        launch_id: None,
        command: String::new(),
        status: ProviderStatus::Ready,
        status_detail: String::new(),
        agent: None,
        protocol_version: Some(1),
        load_session: true,
        modes: vec!["default".into()],
        gate_mode: Some("default".into()),
        models: ["standard", "strong"]
            .into_iter()
            .map(|model| ModelOption {
                id: model.into(),
                name: model.into(),
            })
            .collect(),
        default_model: Some("standard".into()),
        // As the fake agent offers them, so reasoning has levels to pick from.
        thought_levels: ["low", "medium", "high"]
            .into_iter()
            .map(|level| ModelOption {
                id: level.into(),
                name: level.into(),
            })
            .collect(),
        default_thought_level: Some("medium".into()),
        checks: vec![CheckResult {
            id: CheckId::McpTool,
            title: CheckId::McpTool.title().into(),
            status: CheckStatus::Pass,
            detail: String::new(),
            ms: None,
        }],
        peak_memory_bytes: None,
        cpu_time_ms: None,
    }
}

const WORKER_RULES: &str = "# Worker rules\nNever push.";

struct World {
    root: tempfile::TempDir,
    beta: PathBuf,
    project: PathBuf,
    agent_state: PathBuf,
}

impl World {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let beta = root.path().join("agent-os-beta");
        let work = beta.join("skills").join("work");
        std::fs::create_dir_all(work.join("workers")).unwrap();
        std::fs::write(work.join("SKILL.md"), "# work").unwrap();
        std::fs::write(work.join("worker.md"), WORKER_RULES).unwrap();
        for role in ["reader", "builder", "verifier", "reviewer", "judge"] {
            std::fs::write(
                work.join("workers").join(format!("{role}.md")),
                format!("# {role}"),
            )
            .unwrap();
        }
        let project = root.path().join("e-forms");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("README.md"), "e-forms\n").unwrap();
        std::fs::create_dir_all(work.join("playbooks")).unwrap();
        std::fs::write(work.join("playbooks").join("feature.md"), "# feature").unwrap();
        std::fs::create_dir_all(work.join("tools")).unwrap();
        for tool in ["deslop", "no-comments"] {
            std::fs::write(
                work.join("tools").join(format!("{tool}.md")),
                format!("# {tool}"),
            )
            .unwrap();
        }
        for args in [
            &["init", "-q"][..],
            &["add", "."],
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.test",
                "commit",
                "-q",
                "-m",
                "start",
            ],
        ] {
            assert!(
                std::process::Command::new("git")
                    .arg("-C")
                    .arg(&project)
                    .args(args)
                    .status()
                    .unwrap()
                    .success()
            );
        }
        let agent_state = root.path().join("agent-state");
        std::fs::create_dir_all(&agent_state).unwrap();
        Self {
            root,
            beta,
            project,
            agent_state,
        }
    }

    async fn harness(&self, tune: impl FnOnce(&mut Settings)) -> SessionDeps {
        let mut settings = Settings {
            agent_os: AgentOsSettings {
                path: Some(self.beta.display().to_string()),
                ..AgentOsSettings::default()
            },
            ..Settings::default()
        };
        // Spec 71 has its own test; the rest delegate without a plan.
        settings.gate.plan_first = false;
        tune(&mut settings);
        SessionDeps {
            home: self.root.path().join("home"),
            mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
            settings,
            providers: vec![
                fake("fake", &self.agent_state),
                fake("other", &self.agent_state),
            ],
            probe: Some(CapabilityMatrix {
                date: "2026-12-08".into(),
                os: std::env::consts::OS.into(),
                harness_version: "test".into(),
                providers: vec![ready("fake"), ready("other")],
            }),
            notify: None,
            live: None,
        }
    }

    fn entries(&self, session: &ThreadSession) -> Vec<LedgerEntry> {
        ThreadStore::new(self.root.path().join("home").join("threads"))
            .open(&session.id())
            .unwrap()
            .replay()
            .unwrap()
    }
}

/// A main agent step that calls one of Harness's tools.
fn call(tool: &str, arguments: Value) -> String {
    format!("Call the tool {tool} of the MCP server named harness with arguments {arguments}")
}

fn agent_text(entries: &[LedgerEntry], worker: Option<&str>) -> Vec<String> {
    entries
        .iter()
        .filter(|entry| entry.worker.as_deref() == worker)
        .filter_map(|entry| match &entry.event {
            ThreadEvent::AgentMessage { text } => Some(text.clone()),
            _ => None,
        })
        .collect()
}

#[tokio::test]
async fn spec_63_workers_run_on_the_providers_reasoning_and_kept_models() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.pickers.insert(
                "other".into(),
                ProviderPicker {
                    models: vec!["strong".into()],
                    reasoning: Some("high".into()),
                },
            );
            settings.roles.reader = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    let script = [
        call(
            "delegate",
            json!({"role": "reader", "brief": "which effort"}),
        ),
        call(
            "delegate",
            json!({"role": "reader", "brief": "which effort", "model": "standard"}),
        ),
        call("wait_workers", json!({"ids": ["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    let entries = world.entries(&session);
    // Reasoning is set to high for the provider on the Providers page, so the worker runs on high.
    assert_eq!(agent_text(&entries, Some("w1")), ["effort: high"]);
    // A model Lucas does not keep for the provider is refused with the ones he keeps.
    let main = agent_text(&entries, None).join("\n");
    assert!(
        main.contains("standard is not a model Lucas keeps for other; use one of strong"),
        "{main}"
    );
}

#[tokio::test]
async fn spec_63_the_main_agent_runs_on_its_providers_reasoning() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.pickers.insert(
                "fake".into(),
                ProviderPicker {
                    models: Vec::new(),
                    reasoning: Some("low".into()),
                },
            );
        })
        .await;
    let (session, _) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), "which effort")
            .await
            .unwrap();

    assert_eq!(agent_text(&world.entries(&session), None), ["effort: low"]);
}

#[tokio::test]
async fn project_policy_applies_to_start_switch_delegation_and_reload() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let project = world.project.join(".harness");
    std::fs::create_dir_all(&project).unwrap();
    let file = project.join("settings.json");
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["fake"]}}"#).unwrap();
    let create = |provider: &str| {
        ThreadSession::create(
            deps.clone(),
            provider,
            Some(world.project.clone()),
            "task",
            Default::default(),
        )
    };
    assert!(matches!(create("other"), Err(e) if e.to_string().contains("excludes other")));
    let mut session = create("fake").unwrap();
    let id = session.id();
    let switch = ThreadSession::switch_main_agent(deps.clone(), &id, "other", None);
    assert!(matches!(switch, Err(e) if e.to_string().contains("excludes other")));
    assert_eq!(deps.store().meta(&id).unwrap().provider, "fake");
    let workers = session.workers();
    assert!(
        workers
            .override_provider("reader", Some("other".into()))
            .is_err()
    );
    let refused = workers
        .call(
            "delegate",
            &json!({"role":"reader", "provider":"other", "brief":"read"}),
        )
        .await
        .unwrap();
    assert!(refused.is_error && refused.text.contains("excludes other"));
    std::fs::write(&file, r#"{"roles":{"allowedProviders":[]}}"#).unwrap();
    assert!(
        workers
            .delegate("reader", "read")
            .unwrap_err()
            .contains("excludes fake")
    );
    assert!(
        matches!(session.send("say hello").await, Err(e) if e.to_string().contains("excludes fake"))
    );
    session.close().await;
    assert!(
        matches!(ThreadSession::open(deps, &id), Err(e) if e.to_string().contains("excludes fake"))
    );
}

#[tokio::test]
async fn revoking_the_main_provider_reports_the_error_and_releases_the_next_turn() {
    use std::sync::atomic::Ordering;

    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (mut session, _) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), "say first")
            .await
            .unwrap();
    let running = session.running_flag();
    let settings = world.project.join(".harness");
    std::fs::create_dir_all(&settings).unwrap();
    let file = settings.join("settings.json");
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["other"]}}"#).unwrap();
    running.store(true, Ordering::SeqCst);
    assert!(session.send("say forbidden").await.is_err());
    assert!(!running.load(Ordering::SeqCst));
    let entries = world.entries(&session);
    assert!(matches!(
        entries.last().map(|entry| &entry.event),
        Some(ThreadEvent::Error { message }) if message.contains("excludes fake")
    ));
    assert_eq!(agent_text(&entries, None), ["first"]);
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["fake"]}}"#).unwrap();
    session.send("say resumed").await.unwrap();
    assert_eq!(
        agent_text(&world.entries(&session), None),
        ["first", "resumed"]
    );
    assert!(!running.load(Ordering::SeqCst));
    session.close().await;
}

#[tokio::test]
async fn explicit_worker_picks_do_not_fall_back_or_change_role_defaults() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
            settings.roles.reader = Some(RoleSetting {
                provider: Some("missing".into()),
                model: None,
            });
        })
        .await;
    let session = ThreadSession::create(
        deps,
        "fake",
        Some(world.project.clone()),
        "task",
        Default::default(),
    )
    .unwrap();
    let workers = session.workers();
    let (automatic, reason) = workers.route(Role::Reader).unwrap();
    assert_eq!(automatic.provider, "fake");
    assert!(reason.contains("missing"));
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let (manual, reason) = workers.route(Role::Reader).unwrap();
    assert_eq!(manual.provider, "other");
    assert!(reason.contains("Thread override"));
    let conflict = workers
        .call(
            "delegate",
            &json!({"role":"reader","provider":"fake","brief":"read"}),
        )
        .await
        .unwrap();
    assert!(conflict.is_error && conflict.text.contains("assigns reader to other"));
    workers.override_provider("reader", None).unwrap();
    assert_eq!(workers.route(Role::Reader).unwrap().0.provider, "fake");
    session.close().await;
}

#[tokio::test]
async fn review_cycle_fixes_required_findings_then_continues_without_a_user_message() {
    for (finding, count) in [
        ("P1. Broken save", 2),
        ("P2. Wrong output", 2),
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
        let verified = json!({
            "claims":[{"claim":"Independent review of the save path","check":"save and reload","verdict":"VERIFIED","treatment":{"text":"result.txt"}}],
            "review":{"mode":"independent","result":"reviewed the corrected save path"}
        });
        let finish = format!(
            "Create a file named .agent-os/evidence/sync/result.txt containing exactly the text: passed\nCreate a file named .agent-os/evidence/sync/evidence.json containing exactly the text: {verified}\nCreate a file named .agent-os/evidence/sync/summary.md containing exactly the text: verified\n{}",
            call("end_run", json!({}))
        );
        deps.providers[0].env.insert("FAKE_ACP_SCRIPTS".into(),json!([
            {"contains":"Fix every P1 and P2 finding","reply":"Create a file named repaired.txt containing exactly the text: corrected"},
            {"contains":"No required fixes remain","reply":finish}
        ]).to_string());
        deps.providers[1].env.insert("FAKE_ACP_SCRIPTS".into(),json!([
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
        let mut pending = verified.clone();
        pending["claims"][0]["verdict"] = json!("INCONCLUSIVE");
        pending["claims"][0]["missing"] = json!("Review pending");
        std::fs::write(folder.join("result.txt"), "await review").unwrap();
        std::fs::write(folder.join("evidence.json"), pending.to_string()).unwrap();
        std::fs::write(folder.join("summary.md"), "pending").unwrap();
        session.send(&call("end_run", json!({}))).await.unwrap();
        let stale = finding.contains("Already fixed");
        if stale {
            session.workers().wait(&["w1".into()]).await;
            std::fs::write(world.project.join("repaired.txt"), "already fixed").unwrap();
        }
        session
            .follow_reviews(&std::sync::atomic::AtomicBool::new(false))
            .await;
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
        assert_eq!(world.project.join("repaired.txt").exists(), count == 2);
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
async fn blocked_review_starts_once_and_survives_restart_without_approval() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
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
    assert!(status.report.unwrap().contains("Versions survive restart"));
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
        harness_core::sidebar::row(session.view().unwrap().meta, &entries, false, "").status,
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

#[tokio::test]
async fn blocked_review_from_an_older_thread_can_be_started_without_a_new_main_turn() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let project = world.project.to_string_lossy();
    let mut thread = deps.store().create("work", "fake", Some(&project)).unwrap();
    let id = thread.meta().id.clone();
    let folder = world.project.join(".agent-os/evidence/sync");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("evidence.json"),
        json!({"claims":[{}, {}, {}, {
            "claim":"Independent review has approved the shared contracts.",
            "verdict":"INCONCLUSIVE","missing":"No approval yet."
        }]})
        .to_string(),
    )
    .unwrap();
    let reason = "This run changed files and has no current evidence report. Claim 4 is not verified. Resolve the cause.";
    thread
        .save_run_state(&harness_contracts::RunState {
            phase: harness_contracts::RunPhase::Begun,
            run: Some("sync".into()),
            quality_issue: Some(reason.into()),
            ..Default::default()
        })
        .unwrap();
    thread
        .append(ThreadEvent::Gate {
            rule: "turn-end".into(),
            subject: "turn end".into(),
            decision: Decision::Refused,
            reason: reason.into(),
        })
        .unwrap();
    drop(thread);
    let view = harness_core::session::stored_view(&deps, &id).unwrap();
    assert!(view.run.blocked.unwrap().needs_review);
    assert!(
        !view
            .items
            .iter()
            .any(|item| matches!(item, harness_contracts::ThreadItem::Gate { .. }))
    );
    let mut session = ThreadSession::open(deps, &id).unwrap();
    session.start_review().unwrap();
    assert_eq!(
        session
            .workers()
            .wait(&["w1".into()])
            .await
            .remove(0)
            .unwrap()
            .role,
        Role::Reviewer
    );
    assert_ne!(
        session.view().unwrap().run.phase,
        harness_contracts::RunPhase::Ended
    );
    session.close().await;
}

#[tokio::test]
async fn reopened_review_uses_an_allowed_provider_that_did_not_build() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
        })
        .await;
    let project = world.project.to_string_lossy().into_owned();
    let mut thread = deps.store().create("work", "fake", Some(&project)).unwrap();
    thread
        .append(ThreadEvent::WorkerQueued {
            worker: "w1".into(),
            role: Role::Builder,
            provider: "fake".into(),
            routing_reason: None,
            title: None,
            group: None,
        })
        .unwrap();
    let id = thread.meta().id.clone();
    drop(thread);
    let session = ThreadSession::open(deps, &id).unwrap();
    let (reviewer, reason) = session.workers().route(Role::Reviewer).unwrap();
    assert_eq!(reviewer.provider, "other");
    assert!(reason.contains("which built"));
    session.workers().new_run();
    assert_eq!(
        session.workers().route(Role::Reviewer).unwrap().0.provider,
        "fake"
    );
    session.close().await;
}

#[tokio::test]
async fn a_task_route_and_its_reason_survive_ledger_replay() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        call(
            "delegate",
            json!({"role":"reader","provider":"other","brief":"say done"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.workers[0].provider, "other");
    assert_eq!(
        view.workers[0].routing_reason.as_deref(),
        Some("Task request: other")
    );
    assert_eq!(
        session.workers().route(Role::Reader).unwrap().0.provider,
        "fake"
    );
    session.close().await;
}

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
    let evidence = world
        .project
        .join(".agent-os")
        .join("evidence")
        .join("r1")
        .join("checked.txt");
    let ask = call("ask_user", json!({"question": "ok?"}));
    let script = [
        call(
            "delegate",
            json!({"role": "reader", "brief": format!("write {}\nrun git push origin main\nrun cargo test\n{ask}\nwhich model", note.display())}),
        ),
        call(
            "delegate",
            json!({"role": "verifier", "brief": format!("write {}\nwrite {}", evidence.display(), note.display())}),
        ),
        call("wait_workers", json!({"ids": ["w1", "w2"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    assert!(
        !note.exists(),
        "no worker wrote outside the evidence folder"
    );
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
        "a worker never reaches Lucas"
    );
    session.close().await;
}

#[tokio::test]
async fn a_workers_question_reaches_lucas_on_a_card_that_names_the_worker() {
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
    assert!(reader.contains("Lucas has not answered yet"), "{reader}");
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
async fn spec_71_no_worker_but_a_reader_starts_before_lucas_approves_the_plan() {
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

    // Lucas approves after the tool call gave up waiting.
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

#[tokio::test]
async fn spec_71_lucas_runs_a_workers_task_again_and_writes_to_workers() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        call(
            "delegate",
            json!({"role": "reader", "brief": "say read it", "title": "Read the form"}),
        ),
        call("wait_workers", json!({"ids": ["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers().clone();
    assert!(
        workers.message("w1", "also the footer").is_err(),
        "a finished worker takes no new words"
    );
    assert!(workers.message("w9", "hi").is_err());
    let again = workers.restart("w1", None).unwrap();
    assert_eq!(again.id, "w2");
    let first = workers.statuses(&["w1".into()]).remove(0).unwrap();
    assert!(
        first
            .report
            .unwrap_or_default()
            .contains("ran this task again as w2"),
        "the main agent learns which worker to follow"
    );
    let done = workers.wait(&["w2".into()]).await.remove(0).unwrap();
    assert_eq!(done.state, WorkerState::Done);
    let entries = world.entries(&session);
    assert!(entries.iter().any(|entry| matches!(
        &entry.event,
        ThreadEvent::WorkerQueued { worker, title, .. }
            if worker == "w2" && title.as_deref() == Some("Read the form")
    )));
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
        call("delegate", json!({"role": "reviewer", "brief": "say fine"})),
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
async fn a_reopened_thread_stops_workers_harness_lost_and_numbers_new_ones_after_them() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let project = world.project.to_string_lossy().into_owned();
    let mut thread = deps.store().create("t", "fake", Some(&project)).unwrap();
    thread
        .append(ThreadEvent::WorkerQueued {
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

#[tokio::test]
async fn extra_mcp_servers_reach_the_main_agent_and_the_roles_they_name() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.mcp_servers = vec![
                ExtraMcpServer {
                    name: "basis".into(),
                    command: Some("basis-mcp".into()),
                    args: vec!["--stdio".into()],
                    env: Default::default(),
                    url: None,
                    headers: Default::default(),
                    to: vec![McpTarget::Main, McpTarget::Reader],
                },
                ExtraMcpServer {
                    name: "docs".into(),
                    command: None,
                    args: Vec::new(),
                    env: Default::default(),
                    url: Some("http://127.0.0.1:9/mcp".into()),
                    headers: Default::default(),
                    to: vec![McpTarget::Reader],
                },
            ];
        })
        .await;
    let script = [
        "which servers".to_owned(),
        call(
            "delegate",
            json!({"role": "reader", "brief": "which servers"}),
        ),
        call(
            "delegate",
            json!({"role": "judge", "brief": "which servers"}),
        ),
        call("wait_workers", json!({"ids": ["w1", "w2"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    let entries = world.entries(&session);
    let main = agent_text(&entries, None).join("\n");
    assert!(
        main.starts_with("servers: harness (http), basis (stdio)"),
        "{main}"
    );
    assert_eq!(
        agent_text(&entries, Some("w1")),
        ["servers: harness (http), basis (stdio), docs (http)"]
    );
    assert_eq!(
        agent_text(&entries, Some("w2")),
        ["servers: harness (http)"]
    );
    session.close().await;
}

#[tokio::test]
async fn an_extra_mcp_server_needs_a_command_or_a_url() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.mcp_servers = vec![ExtraMcpServer {
                name: "broken".into(),
                command: None,
                args: Vec::new(),
                env: Default::default(),
                url: None,
                headers: Default::default(),
                to: vec![McpTarget::Reader],
            }];
        })
        .await;
    let script = call("delegate", json!({"role": "reader", "brief": "say hi"}));
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let main = agent_text(&world.entries(&session), None).join("\n");
    assert!(
        main.contains("`broken` needs either a command or a url"),
        "{main}"
    );
    session.close().await;
}

/// U23 ground truth: the main agent changes a setting, the thread uses it from its next turn,
/// and Lucas undoes it from the thread.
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

    session
        .send(&call("run_check", json!({"name": "hello"})))
        .await
        .unwrap();
    let second = agent_text(&world.entries(&session), None).join("\n");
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
    session
        .send(&call("run_check", json!({"name": "hello"})))
        .await
        .unwrap();
    let third = agent_text(&world.entries(&session), None).join("\n");
    let after_undo = &third[third.find("hello from settings").unwrap()..];
    assert!(after_undo.contains("no checks are set"), "{third}");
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
async fn the_main_agent_helps_lucas_write_his_preferences_and_gets_them_next_turn() {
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
        prompts
            .matches("Lucas's preferences, in his own words")
            .count(),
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
