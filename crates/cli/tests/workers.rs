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
        let home = self.root.path().join("home");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(
            home.join("settings.json"),
            serde_json::to_vec(&settings).unwrap(),
        )
        .unwrap();
        SessionDeps {
            home,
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
async fn live_update_allows_a_new_provider_override_and_launch_in_the_open_session() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
        })
        .await;
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let allow = |providers: &[&str]| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"roles":{"allowedProviders":providers}}).to_string(),
        )
        .unwrap()
    };
    allow(&["fake"]);
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let choose = || workers.override_provider("reader", Some("other".into()));
    assert!(choose().unwrap_err().contains("excludes other"));
    allow(&["fake", "other"]);
    choose().unwrap();
    assert_eq!(workers.route(Role::Reader).unwrap().0.provider, "other");
    let reader = workers.delegate("reader", "say selected").unwrap();
    let rows = workers.wait(&[reader.id]).await;
    let result = rows[0].as_ref().unwrap();
    assert_eq!(result.state, WorkerState::Done);
    assert_eq!(result.provider, "other");
    allow(&["fake"]);
    assert!(choose().unwrap_err().contains("excludes other"));
    assert!(workers.delegate("reader", "say forbidden").is_err());
    workers.override_provider("reader", None).unwrap();
    assert_eq!(workers.route(Role::Reader).unwrap().0.provider, "fake");
    session.close().await;
}

#[tokio::test]
async fn live_update_keeps_a_failed_prerequisite_and_retry_when_an_unrelated_step_is_added() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let left = json!({"id":"left","text":"Left","status":"completed"});
    let right = json!({"id":"right","text":"Right","status":"completed"});
    let next = json!({"id":"b","text":"Next","dependsOn":["a"]});
    let script = [
        call(
            "write_task_list",
            json!({"items":[left,right,{"id":"a","text":"First","dependsOn":["left","right"]},next]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"wait","group":"a"}),
        ),
        call("stop_worker", json!({"id":"w1"})),
        call("wait_workers", json!({"ids":["w1"]})),
        call(
            "write_task_list",
            json!({"items":[
                {"id":"x","text":"Independent"},left,right,
                {"id":"a","text":"First","status":"completed","dependsOn":["left","right"]},
                next
            ]}),
        ),
    ]
    .join("\n");
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let view = session.view().unwrap();
    let graph = view.graph.unwrap();
    assert_eq!(graph[3].status, "failed");
    assert_eq!(graph[3].owner.as_deref(), Some("w1"));
    assert!(graph[3].retry && view.workers[0].can_restart);
    assert_eq!(graph[4].waiting, ["a"]);
    session
        .send(&call(
            "write_task_list",
            json!({"items":[
                {"id":"x","text":"Independent"},left,right,
                {"id":"a","text":"First","status":"completed","dependsOn":["right","left"]},next
            ]}),
        ))
        .await
        .unwrap();
    let reordered = session.view().unwrap();
    let graph = reordered.graph.unwrap();
    assert_eq!(graph[3].status, "failed");
    assert_eq!(graph[3].owner.as_deref(), Some("w1"));
    assert!(graph[3].retry && reordered.workers[0].can_restart);
    assert_eq!(graph[4].waiting, ["a"]);
    let workers = session.workers();
    assert!(
        workers
            .delegate_task(
                "reader",
                "say forbidden",
                None,
                Some("b".into()),
                Default::default()
            )
            .unwrap_err()
            .contains("b waits for a")
    );
    let retry = workers.restart("w1", None).unwrap();
    assert_eq!(
        session.view().unwrap().graph.unwrap()[3].owner.as_deref(),
        Some(retry.id.as_str())
    );
    workers.stop(&retry.id).unwrap();
    workers.wait(&[retry.id]).await;
    session.close().await;
}

#[tokio::test]
async fn graph_retry_uses_the_new_provider_without_the_old_model() {
    check_graph_retry_provider("strong", "standard").await;
    check_graph_retry_provider("standard", "strong").await;
}

async fn check_graph_retry_provider(original: &str, allowed: &str) {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            settings.roles.reader = Some(RoleSetting {
                provider: Some("fake".into()),
                model: Some(original.into()),
            });
            settings.pickers.insert(
                "other".into(),
                ProviderPicker {
                    models: vec![allowed.into()],
                    reasoning: None,
                },
            );
        })
        .await;
    deps.providers
        .iter_mut()
        .find(|provider| provider.id == "fake")
        .unwrap()
        .env
        .insert("FAKE_ACP_SIGNED_OUT".into(), "1".into());
    let script = [
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"Read"},{"id":"b","text":"Read later"}]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"which model","group":"a"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "other", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.all().remove(0);
    assert_eq!(first.state, WorkerState::Failed);
    assert_eq!(first.provider, "fake");
    assert_eq!(first.model.as_deref(), Some(original));
    let later = workers
        .delegate_task(
            "reader",
            "which model",
            None,
            Some("b".into()),
            Default::default(),
        )
        .unwrap();
    let failed = workers.wait(std::slice::from_ref(&later.id)).await;
    assert_eq!(failed[0].as_ref().unwrap().state, WorkerState::Failed);
    let blocker = workers.delegate("verifier", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers.restart(&later.id, None).unwrap();
    assert_eq!(queued.provider, "fake");
    assert_eq!(queued.state, WorkerState::Queued);
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let graph = session.view().unwrap().graph.unwrap();
    assert!(graph[0].retry);
    let retry = workers
        .restart(graph[0].owner.as_deref().unwrap(), None)
        .unwrap();
    assert_eq!(retry.provider, "other");
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(&[retry.id, queued.id]).await;
    for row in rows {
        let done = row.unwrap();
        assert_eq!(done.state, WorkerState::Done);
        assert_eq!(done.provider, "other");
        assert_eq!(done.ran_on.as_deref(), Some(allowed));
        assert_eq!(done.report.unwrap(), format!("model: {allowed}"));
    }
    assert!(
        session
            .view()
            .unwrap()
            .graph
            .unwrap()
            .iter()
            .all(|node| node.status == "completed")
    );
    session.close().await;
}

#[tokio::test]
async fn restricted_worker_does_not_prompt_an_excluded_default_when_the_kept_model_disappears() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.pickers.insert(
                "other".into(),
                ProviderPicker {
                    models: vec!["strong".into()],
                    reasoning: None,
                },
            );
        })
        .await;
    let marker = world.root.path().join("retired");
    std::fs::write(&marker, "retired").unwrap();
    deps.providers
        .iter_mut()
        .find(|p| p.id == "other")
        .unwrap()
        .env
        .insert(
            "FAKE_ACP_RETIRE_STRONG".into(),
            marker.display().to_string(),
        );
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let original = workers.delegate("reader", "which model").unwrap();
    workers.wait(std::slice::from_ref(&original.id)).await;
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let retry = workers.restart(&original.id, None).unwrap();
    let rows = workers.wait(std::slice::from_ref(&retry.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed);
    assert!(
        refused
            .report
            .as_deref()
            .unwrap()
            .contains("No prompt sent")
    );
    assert!(
        !world
            .entries(&session)
            .iter()
            .any(|entry| matches!(&entry.event,
        ThreadEvent::WorkerStarted{worker,..} if worker==&retry.id))
    );
    session.close().await;
}

#[tokio::test]
async fn invalid_retry_preserves_a_running_worker_and_its_graph_ownership() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = call(
        "write_task_list",
        json!({"items":[{"id":"a","text":"Read"}]}),
    );
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers
        .delegate_task("reader", "wait", None, Some("a".into()), Default::default())
        .unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&first.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    assert_eq!(
        running[0].as_ref().unwrap().ran_on.as_deref(),
        Some("standard")
    );
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"workers":{"maxParallel":0}}"#,
    )
    .unwrap();
    let error = workers.restart(&first.id, None).unwrap_err();
    assert!(error.contains("maxParallel"), "{error}");
    assert_eq!(workers.all().len(), 1);
    assert_eq!(workers.all()[0].state, WorkerState::Running);
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart && view.workers[0].restart_models.is_empty());
    assert_eq!(
        view.graph.unwrap()[0].owner.as_deref(),
        Some(first.id.as_str())
    );
    let keep = |models: &[&str]| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"pickers":{"fake":{"models":models}}}).to_string(),
        )
        .unwrap()
    };
    keep(&["gone"]);
    let attempt = workers.restart(&first.id, None);
    let unchanged = workers.all();
    assert!(
        attempt.is_err(),
        "retry: {attempt:?}, workers: {unchanged:?}"
    );
    assert_eq!(unchanged.len(), 1);
    assert_eq!(unchanged[0].state, WorkerState::Running);
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart);
    assert!(view.workers[0].restart_models.is_empty());
    assert_eq!(
        view.graph.unwrap()[0].owner.as_deref(),
        Some(first.id.as_str())
    );
    keep(&["strong"]);
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart);
    assert_eq!(
        view.workers[0]
            .restart_models
            .iter()
            .map(|m| m.id.as_str())
            .collect::<Vec<_>>(),
        ["strong"]
    );
    assert!(workers.restart(&first.id, Some("standard".into())).is_err());
    assert_eq!(workers.all().len(), 1);
    assert_eq!(workers.all()[0].state, WorkerState::Running);
    let replacement = workers.restart(&first.id, Some("strong".into())).unwrap();
    let rows = workers
        .wait_until(
            std::slice::from_ref(&replacement.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    assert_eq!(rows[0].as_ref().unwrap().ran_on.as_deref(), Some("strong"));
    workers.stop(&replacement.id).unwrap();
    workers.wait(&[replacement.id]).await;
    session.close().await;
}

#[tokio::test]
async fn missing_picker_models_block_retries_until_an_offered_id_is_allowed() {
    let world = World::new();
    let deps = world
        .harness(|settings| settings.workers.max_parallel = 1)
        .await;
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "which model").unwrap();
    let rows = workers.wait(std::slice::from_ref(&first.id)).await;
    assert_eq!(
        rows[0].as_ref().unwrap().ran_on.as_deref(),
        Some("standard")
    );
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let keep = |models: &[&str]| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"pickers":{"fake":{"models":models}}}).to_string(),
        )
        .unwrap()
    };
    keep(&["gone"]);
    let error = workers.restart(&first.id, None).unwrap_err();
    assert!(error.contains("None of the configured models"), "{error}");
    assert_eq!(workers.all().len(), 1);
    assert!(
        workers
            .override_provider("reader", Some("fake".into()))
            .is_err()
    );
    keep(&["gone", "standard"]);
    workers
        .override_provider("reader", Some("fake".into()))
        .unwrap();
    assert!(workers.restart(&first.id, Some("strong".into())).is_err());
    let valid = workers.restart(&first.id, None).unwrap();
    let rows = workers.wait(&[valid.id]).await;
    assert_eq!(
        rows[0].as_ref().unwrap().report.as_deref(),
        Some("model: standard")
    );
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers.restart(&first.id, None).unwrap();
    assert_eq!(queued.state, WorkerState::Queued);
    keep(&["gone"]);
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(std::slice::from_ref(&queued.id)).await;
    assert_eq!(rows[0].as_ref().unwrap().state, WorkerState::Failed);
    assert!(
        !world.entries(&session).iter().any(
            |e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&queued.id)
        )
    );
    session.close().await;
}

#[tokio::test]
async fn retained_model_id_cannot_be_replaced_by_another_models_display_name() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: None,
                model: Some("strong".into()),
            });
        })
        .await;
    let fake = deps
        .probe
        .as_mut()
        .unwrap()
        .providers
        .iter_mut()
        .find(|p| p.provider == "fake")
        .unwrap();
    fake.models
        .iter_mut()
        .find(|m| m.id == "standard")
        .unwrap()
        .name = "strong".into();
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "which model").unwrap();
    let rows = workers.wait(std::slice::from_ref(&first.id)).await;
    assert_eq!(rows[0].as_ref().unwrap().ran_on.as_deref(), Some("strong"));
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"pickers":{"fake":{"models":["standard"]}}}"#,
    )
    .unwrap();
    let error = workers.restart(&first.id, None).unwrap_err();
    assert!(error.contains("strong"), "{error}");
    assert_eq!(workers.all().len(), 1);
    workers
        .override_provider("reader", Some("fake".into()))
        .unwrap();
    assert!(
        workers
            .restart(&first.id, None)
            .unwrap_err()
            .contains("strong")
    );
    session.close().await;
}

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
    assert_eq!(view.plan[0].text, "Provider progress");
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
async fn same_model_retry_refuses_a_model_removed_after_the_first_run() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: None,
                model: Some("strong".into()),
            });
        })
        .await;
    let marker = world.root.path().join("retired");
    deps.providers
        .iter_mut()
        .find(|p| p.id == "fake")
        .unwrap()
        .env
        .insert(
            "FAKE_ACP_RETIRE_STRONG".into(),
            marker.display().to_string(),
        );
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "which model").unwrap();
    let rows = workers.wait(std::slice::from_ref(&first.id)).await;
    assert_eq!(
        rows[0].as_ref().unwrap().report.as_deref(),
        Some("model: strong")
    );
    std::fs::write(&marker, "retired").unwrap();
    let retry = workers.restart(&first.id, None).unwrap();
    let rows = workers.wait(std::slice::from_ref(&retry.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed, "{:?}", refused.report);
    assert!(
        refused
            .report
            .as_deref()
            .unwrap()
            .contains("No prompt sent")
    );
    assert!(
        !world
            .entries(&session)
            .iter()
            .any(|e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&retry.id))
    );
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let switched = workers.restart(&first.id, None).unwrap();
    let rows = workers.wait(&[switched.id]).await;
    let done = rows[0].as_ref().unwrap();
    assert_eq!(done.provider, "other");
    assert_eq!(done.report.as_deref(), Some("model: standard"));
    session.close().await;
}

#[tokio::test]
async fn explicit_retry_model_is_checked_against_the_new_provider_before_prompting() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let other = deps
        .probe
        .as_mut()
        .unwrap()
        .providers
        .iter_mut()
        .find(|p| p.provider == "other")
        .unwrap();
    other.models.retain(|model| model.id != "strong");
    other.models.push(ModelOption {
        id: "retired".into(),
        name: "Retired".into(),
    });
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let first = workers.delegate("reader", "wait").unwrap();
    workers.stop(&first.id).unwrap();
    workers.wait(std::slice::from_ref(&first.id)).await;
    workers
        .override_provider("reader", Some("other".into()))
        .unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.workers[0].provider, "fake");
    assert_eq!(view.workers[0].restart_provider.as_deref(), Some("other"));
    let unavailable = workers
        .restart(&first.id, Some("strong".into()))
        .unwrap_err();
    assert!(
        unavailable.contains("strong") && unavailable.contains("other"),
        "{unavailable}"
    );
    let stale = workers.restart(&first.id, Some("retired".into())).unwrap();
    let rows = workers.wait(std::slice::from_ref(&stale.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed);
    assert!(
        refused
            .report
            .as_deref()
            .unwrap()
            .contains("No prompt sent")
    );
    assert!(
        !world
            .entries(&session)
            .iter()
            .any(|e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&stale.id))
    );
    let valid = workers.restart(&first.id, Some("standard".into())).unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&valid.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    let active = running[0].as_ref().unwrap();
    assert_eq!(active.provider, "other");
    assert_eq!(active.ran_on.as_deref(), Some("standard"));
    workers.stop(&valid.id).unwrap();
    workers.wait(&[valid.id]).await;
    workers.override_provider("reader", None).unwrap();
    assert!(
        session.view().unwrap().workers[0]
            .restart_provider
            .is_none()
    );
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

fn builder_plan(summary: &str) -> String {
    call("propose_plan", json!({"summary":summary,"steps":["Build"]}))
}

fn hold_other_init(world: &World, deps: &mut SessionDeps, address: std::net::SocketAddr) {
    let env = &mut deps
        .providers
        .iter_mut()
        .find(|p| p.id == "other")
        .unwrap()
        .env;
    env.insert("FAKE_ACP_HOLD_INIT".into(), address.to_string());
    env.insert(
        "FAKE_ACP_PROMPT_MARKER".into(),
        world.root.path().join("prompt").display().to_string(),
    );
}

#[tokio::test]
async fn initializing_reader_rechecks_provider_allowlist() {
    check_initializing_reader(
        json!({"roles":{"allowedProviders":["fake"]}}),
        "excludes other",
    )
    .await;
}

#[tokio::test]
async fn initializing_reader_rechecks_model_picker() {
    check_initializing_reader(json!({"pickers":{"other":{"models":["strong"]}}}), "model").await;
}

#[tokio::test]
async fn initializing_reader_rechecks_project_model_pin() {
    check_initializing_reader(
        json!({"roles":{"reader":{"provider":"other","model":"strong"}}}),
        "model",
    )
    .await;
}

async fn check_initializing_reader(policy: Value, reason: &str) {
    use tokio::io::AsyncWriteExt;
    let world = World::new();
    let gate = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    hold_other_init(&world, &mut deps, gate.local_addr().unwrap());
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let file = folder.join("settings.json");
    std::fs::write(&file, r#"{"roles":{"allowedProviders":["fake","other"]}}"#).unwrap();
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let reader = workers.delegate("reader", "say forbidden").unwrap();
    let limit = Duration::from_secs(10);
    let (mut release, _) = tokio::time::timeout(limit, gate.accept())
        .await
        .unwrap()
        .unwrap();
    std::fs::write(file, policy.to_string()).unwrap();
    release.write_all(&[1]).await.unwrap();
    let rows = tokio::time::timeout(limit, workers.wait(&[reader.id]))
        .await
        .unwrap();
    assert!(
        !world.root.path().join("prompt").exists(),
        "reader received a prompt"
    );
    let row = rows[0].as_ref().unwrap();
    assert_eq!(row.state, WorkerState::Failed);
    assert!(row.report.as_deref().unwrap().contains(reason), "{row:?}");
    session.close().await;
}

async fn approved_builder_session(
    world: &World,
    hold_init: Option<std::net::SocketAddr>,
) -> ThreadSession {
    let mut deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            if hold_init.is_some() {
                settings.roles.builder = Some(RoleSetting {
                    provider: Some("other".into()),
                    model: None,
                });
            }
            settings.gate.plan_first = true;
            settings.gate.question_wait_seconds = 0;
            settings.threads.default_trust = harness_contracts::Trust::Ask;
        })
        .await;
    if let Some(address) = hold_init {
        hold_other_init(world, &mut deps, address);
    }
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call(
            "begin_stage",
            json!({"journey":"something-new","stage":"feature","run":"q","check":"build once"}),
        ),
        builder_plan("First"),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    approve_latest_plan(world, &session);
    session
}

fn approve_latest_plan(world: &World, session: &ThreadSession) {
    let card = world
        .entries(session)
        .into_iter()
        .rev()
        .find_map(|e| match e.event {
            ThreadEvent::Card { id, .. } => Some(id),
            _ => None,
        })
        .unwrap();
    let _ = session.card_answerer().answer(&card, "Run it");
    assert_eq!(session.hub().plan_refusal("builder"), None);
}

#[tokio::test]
async fn initializing_builder_cannot_prompt_after_plan_replacement() {
    check_builder_plan_replacement(false).await;
}

#[tokio::test]
async fn initializing_builder_cannot_use_approval_of_a_replacement_plan() {
    check_builder_plan_replacement(true).await;
}

async fn check_builder_plan_replacement(approve: bool) {
    use tokio::io::AsyncWriteExt;
    let world = World::new();
    let gate = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut session = approved_builder_session(&world, Some(gate.local_addr().unwrap())).await;
    let workers = session.workers().clone();
    let builder = workers.delegate("builder", "say forbidden").unwrap();
    let limit = Duration::from_secs(10);
    let (mut release, _) = tokio::time::timeout(limit, gate.accept())
        .await
        .unwrap()
        .unwrap();
    session.send(&builder_plan("Replacement")).await.unwrap();
    assert!(session.hub().plan_refusal("builder").is_some());
    if approve {
        approve_latest_plan(&world, &session);
    }
    release.write_all(&[1]).await.unwrap();
    let rows = tokio::time::timeout(limit, workers.wait(std::slice::from_ref(&builder.id)))
        .await
        .unwrap();
    assert!(
        !world.root.path().join("prompt").exists(),
        "builder received a prompt"
    );
    let row = rows[0].as_ref().unwrap();
    assert_eq!(row.state, WorkerState::Failed);
    if approve {
        assert!(row.report.as_deref().unwrap().contains("replaced"));
        assert!(!session.view().unwrap().workers[0].can_restart);
        assert!(
            workers
                .restart(&builder.id, None)
                .unwrap_err()
                .contains("replaced")
        );
        let fresh = workers.delegate("builder", "say current").unwrap();
        let (mut release, _) = tokio::time::timeout(limit, gate.accept())
            .await
            .unwrap()
            .unwrap();
        release.write_all(&[1]).await.unwrap();
        let rows = tokio::time::timeout(limit, workers.wait(&[fresh.id]))
            .await
            .unwrap();
        assert_eq!(rows[0].as_ref().unwrap().report.as_deref(), Some("current"));
        assert!(world.root.path().join("prompt").exists());
    } else {
        assert!(row.report.as_deref().unwrap().contains("propose_plan"));
    }
    session.close().await;
}

#[tokio::test]
async fn undispatched_builder_cannot_use_approval_of_a_replacement_plan() {
    use harness_contracts::{QueueAction, QueueTask};
    let world = World::new();
    let mut session = approved_builder_session(&world, None).await;
    let hub = session.hub().clone();
    let workers = session.workers().clone();
    let queue = hub.work_queue();
    let (_, finished) = queue
        .start(
            QueueAction::Start {
                token: queue.view(&hub).token,
                minutes: 60,
                parallel: 1,
                tasks: vec![
                    QueueTask {
                        after: None,
                        role: Role::Reader,
                        brief: "wait".into(),
                    },
                    QueueTask {
                        after: None,
                        role: Role::Builder,
                        brief: "say forbidden".into(),
                    },
                ],
            },
            workers.clone(),
            hub.clone(),
        )
        .unwrap();
    let limit = Duration::from_secs(10);
    let running = workers
        .wait_until(&["w1".into()], limit, |rows| {
            rows[0]
                .as_ref()
                .is_ok_and(|row| row.state == WorkerState::Running)
        })
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    session.send(&builder_plan("Replacement")).await.unwrap();
    approve_latest_plan(&world, &session);
    workers.stop("w1").unwrap();
    tokio::time::timeout(limit, finished)
        .await
        .unwrap()
        .unwrap();
    let view = queue.view(&hub);
    let builder = &view.jobs[1];
    assert!(builder.worker.is_none(), "{builder:?}");
    assert!(builder.error.as_deref().unwrap().contains("replaced"));
    session.close().await;
}

#[tokio::test]
async fn waiting_builder_cannot_start_after_plan_replacement() {
    use harness_contracts::{QueueAction, QueueTask};
    let world = World::new();
    let mut session = approved_builder_session(&world, None).await;
    let hub = session.hub().clone();
    assert_eq!(hub.plan_refusal("builder"), None);
    let workers = session.workers().clone();
    let blocker = workers.delegate("builder", "wait").unwrap();
    let limit = Duration::from_secs(10);
    let running = workers
        .wait_until(std::slice::from_ref(&blocker.id), limit, |rows| {
            rows[0].as_ref().unwrap().state == WorkerState::Running
        })
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queue = hub.work_queue();
    let (_, finished) = queue
        .start(
            QueueAction::Start {
                token: queue.view(session.hub()).token,
                minutes: 60,
                parallel: 1,
                tasks: vec![QueueTask {
                    after: None,
                    role: Role::Builder,
                    brief: "say forbidden".into(),
                }],
            },
            workers.clone(),
            hub.clone(),
        )
        .unwrap();
    let ids = ["w2".to_owned()];
    let queued = workers
        .wait_until(&ids, limit, |rows| rows[0].is_ok())
        .await;
    assert_eq!(queued[0].as_ref().unwrap().state, WorkerState::Queued);
    session.send(&builder_plan("Replacement")).await.unwrap();
    assert!(hub.plan_refusal("builder").is_some());
    let error = workers.restart(&blocker.id, None).unwrap_err();
    assert!(error.contains("propose_plan"), "{error}");
    assert_eq!(workers.all().len(), 2);
    assert_eq!(
        workers.statuses(std::slice::from_ref(&blocker.id))[0]
            .as_ref()
            .unwrap()
            .state,
        WorkerState::Running
    );
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart && view.workers[0].restart_models.is_empty());
    workers.stop(&blocker.id).unwrap();
    tokio::time::timeout(limit, finished)
        .await
        .unwrap()
        .unwrap();
    let rows = workers.wait(&ids).await;
    let builder = rows[0].as_ref().unwrap();
    assert_eq!(builder.state, WorkerState::Failed);
    assert!(builder.report.as_deref().unwrap().contains("propose_plan"));
    assert!(
        !world
            .entries(&session)
            .iter()
            .any(|e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker=="w2"))
    );
    session.close().await;
}

#[tokio::test]
async fn waiting_builder_avoids_the_provider_of_an_existing_reviewer() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let reviewer = workers.delegate("reviewer", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&reviewer.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    let active = running[0].as_ref().unwrap();
    assert_eq!(active.state, WorkerState::Running);
    assert_eq!(active.provider, "other");
    let queued = workers.delegate("builder", "say built").unwrap();
    assert_eq!(queued.provider, "fake");
    assert_eq!(queued.state, WorkerState::Queued);
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"roles":{"builder":{"provider":"other"}}}"#,
    )
    .unwrap();
    workers.stop(&reviewer.id).unwrap();
    let rows = workers.wait(&[queued.id]).await;
    let builder = rows[0].as_ref().unwrap();
    assert_eq!(builder.state, WorkerState::Done);
    assert_eq!(builder.provider, "fake");
    let id = session.id();
    session.close().await;

    let reopened = ThreadSession::open(deps, &id).unwrap();
    let refusal = reopened
        .workers()
        .override_provider("builder", Some("other".into()))
        .unwrap_err();
    assert!(refusal.contains("may not run on other"), "{refusal}");
    reopened.close().await;
}
#[tokio::test]
async fn reopened_review_excludes_the_provider_that_started_a_reassigned_builder() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.workers.max_parallel = 1;
            settings.roles.allowed_providers = Some(vec!["fake".into(), "other".into()]);
            settings.roles.reviewer = Some(RoleSetting {
                provider: Some("other".into()),
                model: None,
            });
        })
        .await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers
        .delegate(
            "builder",
            "Create a file named built.txt containing exactly the text: built",
        )
        .unwrap();
    assert_eq!(queued.provider, "fake");
    assert_eq!(queued.state, WorkerState::Queued);
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        r#"{"roles":{"builder":{"provider":"other"}}}"#,
    )
    .unwrap();
    workers.stop(&blocker.id).unwrap();
    let result = workers.wait(std::slice::from_ref(&queued.id)).await;
    let built = result[0].as_ref().unwrap();
    assert_eq!(built.state, WorkerState::Done);
    assert_eq!(built.provider, "other");
    assert_eq!(built.files, ["built.txt"]);
    assert_eq!(workers.route(Role::Reviewer).unwrap().0.provider, "fake");
    let id = session.id();
    session.close().await;

    let reopened = ThreadSession::open(deps, &id).unwrap();
    let view = reopened.view().unwrap();
    let row = view.workers.iter().find(|row| row.id == queued.id).unwrap();
    assert_eq!(row.provider, "other");
    assert!(row.routing_reason.is_none(), "{:?}", row.routing_reason);
    let workers = reopened.workers();
    assert_eq!(workers.route(Role::Reviewer).unwrap().0.provider, "fake");
    let refused = workers
        .override_provider("reviewer", Some("other".into()))
        .unwrap_err();
    assert!(refused.contains("may not run on other"), "{refused}");
    reopened.close().await;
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
async fn review_fixes_stop_after_the_configured_rounds_and_wait_for_lucas() {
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
async fn queue_revoke_reaps_unresponsive_startup_and_ignored_cancel_and_releases_slot() {
    use harness_contracts::{QueueAction, QueueTask};
    for (startup, individual) in [(true, false), (false, false), (false, true)] {
        let world = World::new();
        let marker = world.root.path().join("cancel.txt");
        let mut deps = world
            .harness(|settings| {
                settings.workers.max_parallel = 1;
                settings.workers.wait_seconds = 1;
                settings.gate.worker_questions = true;
                settings.roles.reader = Some(RoleSetting {
                    provider: Some("other".into()),
                    model: None,
                });
            })
            .await;
        let mode = if startup {
            "FAKE_ACP_WAIT_FOREVER"
        } else {
            "FAKE_ACP_IGNORE_CANCEL"
        };
        deps.providers[1]
            .env
            .insert(mode.into(), marker.display().to_string());
        let script=[
            "plan: playbooks/feature.md".to_owned(),
            call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"q","check":"free the only slot"})),
        ].join("\n");
        let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
        let workers = session.workers();
        let queue = session.hub().work_queue();
        let action = QueueAction::Start {
            token: queue.view(session.hub()).token,
            minutes: 60,
            parallel: 1,
            tasks: vec![
                QueueTask {
                    after: None,
                    role: Role::Reader,
                    brief: "wait".into(),
                },
                QueueTask {
                    after: None,
                    role: Role::Reader,
                    brief: call("read_playbook", json!({"path":"playbooks/feature.md"})),
                },
            ],
        };
        let (view, finished) = queue
            .start(action, workers.clone(), session.hub().clone())
            .unwrap();
        let ids = ["w1".to_owned()];
        let limit = Duration::from_secs(10);
        let running = workers
            .wait_until(&ids, limit, |rows| {
                rows[0].as_ref().is_ok_and(|s| {
                    s.state == WorkerState::Running && (startup || s.ran_on.is_some())
                })
            })
            .await;
        let status = running[0].as_ref().unwrap();
        assert_eq!(status.state, WorkerState::Running);
        assert_eq!(status.ran_on.is_none(), startup);
        let pid = workers.processes()[0].3;
        let targets = [("other".to_string(), pid)];
        let mut sampler = harness_acp::Sampler::new();
        assert_eq!(sampler.sample(&targets, std::time::Instant::now()).len(), 1);
        if individual {
            assert!(queue.active());
            workers.stop(&ids[0]).unwrap();
        } else {
            queue.revoke(workers, Some(&view.token)).unwrap();
        }
        tokio::time::timeout(limit, finished)
            .await
            .unwrap()
            .unwrap();
        let stopped = workers
            .wait_until(&ids, limit, |rows| {
                rows[0].as_ref().unwrap().state.finished()
            })
            .await;
        assert_eq!(stopped[0].as_ref().unwrap().state, WorkerState::Stopped);
        assert!(
            sampler
                .sample(&targets, std::time::Instant::now())
                .is_empty()
        );
        if !startup {
            let reply: Value = serde_json::from_slice(&std::fs::read(marker).unwrap()).unwrap();
            assert!(!world.entries(&session).iter().any(|entry| matches!(&entry.event,
                ThreadEvent::Card {question,..} if question.contains("Continue revoked work?")
            )), "revoked worker published a card: {reply}");
            assert_eq!(reply["question"], "Queue approval expired.");
            assert!(
                reply["read"]["error"]["message"]
                    .as_str()
                    .is_some_and(|error| error.contains("Outside the approved queue actions")),
                "{reply}"
            );
        }
        if individual {
            let second = workers.statuses(&["w2".into()]);
            assert_eq!(
                second[0].as_ref().unwrap().report.as_deref(),
                Some("# feature")
            );
        } else {
            assert_eq!(workers.all().len(), 1);
        }
        let next = workers.delegate("verifier", "say free").unwrap();
        let result = workers
            .wait_until(&[next.id], limit, |rows| {
                rows[0].as_ref().unwrap().state.finished()
            })
            .await;
        assert_eq!(result[0].as_ref().unwrap().report.as_deref(), Some("free"));
        queue.check_session_change().unwrap();
        session.close().await;
    }
}

#[tokio::test]
async fn closing_session_revokes_a_running_reader_and_its_waiting_dependent() {
    use harness_contracts::{JobState, QueueAction, QueueState, QueueTask};
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call(
            "begin_stage",
            json!({"journey":"something-new","stage":"feature","run":"q","check":"stop on close"}),
        ),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers().clone();
    let hub = session.hub().clone();
    let queue = hub.work_queue();
    let start = || QueueAction::Start {
        token: queue.view(&hub).token,
        minutes: 60,
        parallel: 1,
        tasks: vec![
            QueueTask {
                after: None,
                role: Role::Reader,
                brief: "wait".into(),
            },
            QueueTask {
                after: Some(0),
                role: Role::Reader,
                brief: "say forbidden".into(),
            },
        ],
    };
    let (_, finished) = queue.start(start(), workers.clone(), hub.clone()).unwrap();
    let ids = ["w1".to_owned()];
    let limit = Duration::from_secs(10);
    let running = workers
        .wait_until(&ids, limit, |rows| {
            rows[0].as_ref().is_ok_and(|s| s.ran_on.is_some())
        })
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    assert_eq!(queue.view(&hub).jobs[1].state, JobState::Waiting);
    session.close().await;
    assert_eq!(queue.view(&hub).state, QueueState::Revoked);
    tokio::time::timeout(limit, finished)
        .await
        .unwrap()
        .unwrap();
    let stopped = workers
        .wait_until(&ids, limit, |rows| {
            rows[0].as_ref().unwrap().state.finished()
        })
        .await;
    assert_eq!(stopped[0].as_ref().unwrap().state, WorkerState::Stopped);
    assert_eq!(queue.view(&hub).jobs[1].state, JobState::Cancelled);
    assert!(queue.view(&hub).jobs[1].worker.is_none());
    assert_eq!(workers.all().len(), 1);
    assert!(queue.start(start(), workers, hub).is_err());
}

#[tokio::test]
async fn active_builder_checkouts_warn_about_a_shared_contract_until_the_overlap_clears() {
    use harness_contracts::ConflictThread;
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    std::fs::write(world.project.join("inherited.proto"), "already here").unwrap();
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    let ids = [
        workers.delegate("builder", "wait").unwrap().id,
        workers.delegate("builder", "wait").unwrap().id,
    ];
    let running = workers
        .wait_until(&ids, Duration::from_secs(10), |rows| {
            rows.iter().all(|r| r.as_ref().unwrap().ran_on.is_some())
        })
        .await;
    assert!(
        running
            .iter()
            .all(|r| r.as_ref().unwrap().state == WorkerState::Running)
    );
    let scan = || {
        harness_core::review::conflicts(workers.conflict_checkouts(
            session.hub().state(),
            ConflictThread {
                id: session.id(),
                title: "Build".into(),
            },
        ))
        .unwrap()
    };
    assert!(scan().is_empty());
    let root = deps.home.join("worktrees").join(session.id());
    for id in &ids {
        std::fs::write(root.join(id).join("shared.proto"), id).unwrap();
    }
    let warnings = scan();
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contract);
    assert_eq!(warnings[0].path, "shared.proto");
    assert_eq!(warnings[0].threads.len(), 2);
    assert_ne!(warnings[0].threads[0].title, warnings[0].threads[1].title);
    assert!(
        warnings[0]
            .threads
            .iter()
            .all(|thread| thread.id == session.id())
    );
    std::fs::remove_file(root.join(&ids[0]).join("shared.proto")).unwrap();
    assert!(scan().is_empty());
    workers.stop_all().await.unwrap();
    session.close().await;
}

#[tokio::test]
async fn stage_pause_interrupts_a_silent_queue_worker() {
    use harness_contracts::{QueueAction, QueueState, QueueTask};
    let world = World::new();
    std::fs::write(
        world.beta.join("skills/work/playbooks/pause-safely.md"),
        "pause",
    )
    .unwrap();
    let deps = world.harness(|_| {}).await;
    let script=[
        "plan: playbooks/feature.md".to_owned(),
        call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"q","check":"stop queued work"})),
    ].join("\n");
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers().clone();
    let queue = session.hub().work_queue();
    let action = QueueAction::Start {
        token: queue.view(session.hub()).token,
        minutes: 60,
        parallel: 1,
        tasks: vec![QueueTask {
            after: None,
            role: Role::Reader,
            brief: "wait".into(),
        }],
    };
    let (_, finished) = queue
        .start(action, workers.clone(), session.hub().clone())
        .unwrap();
    let ids = ["w1".to_owned()];
    let running = workers
        .wait_until(&ids, Duration::from_secs(10), |statuses| {
            statuses[0]
                .as_ref()
                .is_ok_and(|s| s.state == WorkerState::Running)
        })
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    session
        .send(&call(
            "begin_stage",
            json!({"journey":"the-work-is-interrupted","stage":"pause-safely","run":"q"}),
        ))
        .await
        .unwrap();
    assert!(session.hub().state().paused);
    tokio::time::timeout(Duration::from_secs(5), finished)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(queue.view(session.hub()).state, QueueState::Revoked);
    let stopped = workers
        .wait_until(&ids, Duration::from_secs(10), |statuses| {
            statuses[0].as_ref().unwrap().state.finished()
        })
        .await;
    assert_eq!(stopped[0].as_ref().unwrap().state, WorkerState::Stopped);
    session.close().await;
}

#[tokio::test]
async fn dispatched_reader_uses_the_model_pinned_while_waiting_for_a_slot() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let marker = world.root.path().join("retired");
    deps.providers
        .iter_mut()
        .find(|p| p.id == "fake")
        .unwrap()
        .env
        .insert(
            "FAKE_ACP_RETIRE_STRONG".into(),
            marker.display().to_string(),
        );
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let configure = |model: &str| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"workers":{"maxParallel":1},"roles":{"reader":{"model":model}}}).to_string(),
        )
        .unwrap()
    };
    configure("standard");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers.delegate("reader", "which model").unwrap();
    assert_eq!(queued.model.as_deref(), Some("standard"));
    assert_eq!(queued.state, WorkerState::Queued);
    configure("strong");
    workers.stop(&blocker.id).unwrap();
    let result = workers.wait(&[queued.id]).await;
    let reader = result[0].as_ref().unwrap();
    assert_eq!(reader.ran_on.as_deref(), Some("strong"));
    assert_eq!(reader.report.as_deref(), Some("model: strong"));
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    assert_eq!(
        running[0].as_ref().unwrap().ran_on.as_deref(),
        Some("strong")
    );
    let waiting = workers.delegate("reader", "which model").unwrap();
    assert_eq!(waiting.state, WorkerState::Queued);
    std::fs::write(marker, "retired").unwrap();
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(std::slice::from_ref(&waiting.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed, "{:?}", refused.report);
    assert!(
        refused
            .report
            .as_deref()
            .unwrap()
            .contains("No prompt sent")
    );
    assert!(
        !world
            .entries(&session)
            .iter()
            .any(|entry| matches!(&entry.event,
        ThreadEvent::WorkerStarted{worker,..} if worker==&waiting.id))
    );
    session.close().await;
}

#[tokio::test]
async fn dispatched_reader_rechecks_a_retried_prerequisite_before_launch() {
    check_retried_prerequisite(false).await;
}

#[tokio::test]
async fn initializing_reader_rechecks_a_retried_prerequisite() {
    check_retried_prerequisite(true).await;
}

async fn check_retried_prerequisite(during_init: bool) {
    use tokio::io::AsyncWriteExt;
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    let gate = if during_init {
        let gate = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        hold_other_init(&world, &mut deps, gate.local_addr().unwrap());
        Some(gate)
    } else {
        None
    };
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("settings.json"),
        json!({"workers":{"maxParallel": if during_init { 2 } else { 1 }}}).to_string(),
    )
    .unwrap();
    let script = [
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"First"},{"id":"b","text":"Next","dependsOn":["a"]}]}),
        ),
        call(
            "delegate",
            json!({"role":"reader","brief":"say ready","group":"a"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let dependent = workers
        .delegate_task(
            "reader",
            "say forbidden",
            None,
            Some("b".into()),
            harness_core::workers::Pick {
                provider: during_init.then(|| "other".into()),
                model: None,
            },
        )
        .unwrap();
    let release = if let Some(gate) = gate {
        Some(
            tokio::time::timeout(Duration::from_secs(10), gate.accept())
                .await
                .unwrap()
                .unwrap()
                .0,
        )
    } else {
        assert_eq!(dependent.state, WorkerState::Queued);
        None
    };
    let retry = workers.restart("w1", None).unwrap();
    workers.stop(&retry.id).unwrap();
    assert_eq!(
        workers.wait(&[retry.id]).await[0].as_ref().unwrap().state,
        WorkerState::Stopped
    );
    if let Some(mut release) = release {
        release.write_all(&[1]).await.unwrap();
    }
    workers.stop(&blocker.id).unwrap();
    let result = workers.wait(std::slice::from_ref(&dependent.id)).await;
    let reader = result[0].as_ref().unwrap();
    assert!(
        !world.root.path().join("prompt").exists(),
        "dependent received a prompt"
    );
    assert_eq!(reader.state, WorkerState::Failed);
    assert!(reader.report.as_deref().unwrap().contains("b waits for a"));
    assert!(!world.entries(&session).iter().any(
        |e| matches!(&e.event,ThreadEvent::WorkerStarted{worker,..} if worker==&dependent.id)
    ));
    session.close().await;
}

#[tokio::test]
async fn queue_reloads_model_and_parallel_limit_without_a_coordinator_turn() {
    use harness_contracts::{QueueAction, QueueTask};
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script=[
        "plan: playbooks/feature.md".to_owned(),
        call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"q","check":"start pinned model"})),
    ].join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let queue = session.hub().work_queue();
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    let configure = |model: &str, parallel: u32| {
        std::fs::write(
            folder.join("settings.json"),
            json!({"workers":{"maxParallel":parallel},"roles":{"reader":{"model":model}}})
                .to_string(),
        )
        .unwrap()
    };
    let start = |parallel, briefs: Vec<&str>| {
        queue.start(
            QueueAction::Start {
                token: queue.view(session.hub()).token,
                minutes: 1,
                parallel,
                tasks: briefs
                    .into_iter()
                    .map(|brief| QueueTask {
                        after: None,
                        role: Role::Reader,
                        brief: brief.into(),
                    })
                    .collect(),
            },
            workers.clone(),
            session.hub().clone(),
        )
    };
    configure("strong", 1);
    assert_eq!(
        queue
            .current_view(workers, session.hub())
            .unwrap()
            .max_parallel,
        1
    );
    let (view, finished) = start(1, vec!["wait", "which model"]).unwrap();
    let ids = ["w1".to_owned()];
    let limit = Duration::from_secs(10);
    let first = workers
        .wait_until(&ids, limit, |rows| {
            rows[0].as_ref().is_ok_and(|s| s.ran_on.is_some())
        })
        .await;
    assert_eq!(first[0].as_ref().unwrap().ran_on.as_deref(), Some("strong"));
    assert_eq!(view.max_parallel, 1);
    configure("standard", 1);
    workers.stop("w1").unwrap();
    tokio::time::timeout(limit, finished)
        .await
        .unwrap()
        .unwrap();
    let reports = workers.all();
    assert_eq!(reports[1].ran_on.as_deref(), Some("standard"));
    assert_eq!(reports[1].report.as_deref(), Some("model: standard"));
    assert!(start(2, vec!["which model", "which model"]).is_err());
    configure("strong", 3);
    let (view, finished) = start(3, vec!["wait", "wait", "wait"]).unwrap();
    let ids = ["w3".to_owned(), "w4".to_owned(), "w5".to_owned()];
    let running = workers
        .wait_until(&ids, limit, |rows| {
            rows.iter()
                .all(|row| row.as_ref().is_ok_and(|s| s.ran_on.is_some()))
        })
        .await;
    queue.revoke(workers, Some(&view.token)).unwrap();
    finished.await.unwrap();
    assert!(
        running
            .iter()
            .all(|row| row.as_ref().unwrap().ran_on.as_deref() == Some("strong"))
    );
    session.close().await;
}

#[tokio::test]
async fn stale_queue_form_cannot_cross_a_run_change_or_pause() {
    use harness_contracts::{QueueAction, QueueTask, RunPhase};
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let begin = |run: &str| {
        [
            "plan: playbooks/feature.md".to_owned(),
            call(
                "begin_stage",
                json!({"journey":"something-new","stage":"feature","run":run,"check":"one report"}),
            ),
        ]
        .join("\n")
    };
    let (mut session, _) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), &begin("first"))
            .await
            .unwrap();
    let hub = session.hub().clone();
    let workers = session.workers().clone();
    let queue = hub.work_queue();
    let form = || QueueAction::Start {
        token: queue.current_view(&workers, &hub).unwrap().token,
        minutes: 1,
        parallel: 1,
        tasks: vec![QueueTask {
            role: Role::Reader,
            after: None,
            brief: "say report".into(),
        }],
    };
    let original = form();
    session.send(&call("end_run", json!({}))).await.unwrap();
    assert_eq!(hub.state().phase, RunPhase::Ended);
    hub.open_new_run().unwrap();
    session.send(&begin("second")).await.unwrap();
    assert_eq!(hub.state().run.as_deref(), Some("second"));
    let submit = |action| queue.start(action, workers.clone(), hub.clone());
    let stale = |action| {
        let error = submit(action).expect_err("accepted a stale queue form");
        assert!(error.contains("Refresh first"), "{error}");
    };
    stale(original);
    let second = form();
    hub.hold(true);
    hub.hold(false);
    stale(second);
    assert!(workers.all().is_empty());
    let (_, finished) = submit(form()).unwrap();
    finished.await.unwrap();
    assert_eq!(workers.all().len(), 1);
    session.close().await;
}
#[tokio::test]
async fn approved_queue_runs_each_reader_once_and_never_replays_an_approval() {
    use harness_contracts::{QueueAction, QueueState, QueueTask};
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call("begin_stage", json!({"journey":"something-new","stage":"feature","run":"q1","check":"two ordered reports"})),
    ].join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers().clone();
    let queue = session.hub().work_queue();
    let task = |after, brief: &str| QueueTask {
        after,
        brief: brief.into(),
        role: Role::Reader,
    };
    let action = QueueAction::Start {
        token: queue.view(session.hub()).token,
        minutes: 1,
        parallel: 1,
        tasks: vec![
            task(None, "say first report"),
            task(Some(0), "say second report"),
        ],
    };
    let (_, finished) = queue
        .start(action.clone(), workers.clone(), session.hub().clone())
        .unwrap();
    finished.await.unwrap();
    assert_eq!(queue.view(session.hub()).state, QueueState::Finished);
    let reports = workers.all();
    assert_eq!(reports.len(), 2);
    assert_eq!(reports[0].report.as_deref(), Some("first report"));
    assert_eq!(reports[1].report.as_deref(), Some("second report"));
    assert!(workers.restart(&reports[0].id, None).is_err());
    assert!(
        queue
            .start(action, workers.clone(), session.hub().clone())
            .is_err()
    );
    assert_eq!(workers.all().len(), 2);
    session.close().await;
}

#[tokio::test]
async fn queued_builder_needs_the_users_current_queue_and_worker_selection() {
    use harness_contracts::{JobState, QueueAction, QueueTask};
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script = [
        "plan: playbooks/feature.md".to_owned(),
        call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"queue","check":"manual acceptance"})),
    ].join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    let queue = session.hub().work_queue();
    let form = || QueueAction::Start {
        token: queue.view(session.hub()).token,
        minutes: 1,
        parallel: 1,
        tasks: vec![QueueTask {
            after: None,
            role: Role::Builder,
            brief: "Create a file named manual.txt containing exactly the text: proposed".into(),
        }],
    };
    let action = form();
    session.hub().hold(true);
    assert!(
        queue
            .start(action.clone(), workers.clone(), session.hub().clone())
            .is_err()
    );
    session.hub().hold(false);
    assert!(
        queue
            .start(action, workers.clone(), session.hub().clone())
            .is_err()
    );
    let (view, finished) = queue
        .start(form(), workers.clone(), session.hub().clone())
        .unwrap();
    finished.await.unwrap();
    assert_eq!(queue.view(session.hub()).jobs[0].state, JobState::Done);
    assert!(queue.check_session_change().is_err());
    assert!(!session.view().unwrap().workers[0].can_restart);
    use harness_contracts::{RunPhase, Trust};
    use harness_core::mcp::ToolHandler;
    let refused = session.hub().call("end_run", json!({})).await;
    assert!(
        refused.is_error && refused.text.contains("apply or decline"),
        "{}",
        refused.text
    );
    let original_trust = session.hub().trust();
    session.hub().set_trust(Trust::Ask);
    session.hub().turn_ended();
    assert_eq!(session.hub().state().phase, RunPhase::Begun);
    session.hub().set_trust(original_trust);
    let replacement = QueueAction::Start {
        token: view.token.clone(),
        minutes: 1,
        parallel: 1,
        tasks: vec![QueueTask {
            after: None,
            role: Role::Reader,
            brief: "say next".into(),
        }],
    };
    assert!(
        queue
            .start(replacement.clone(), workers.clone(), session.hub().clone())
            .is_err()
    );
    assert_eq!(queue.view(session.hub()).token, view.token);
    let refused = workers
        .call("accept_worker", &json!({"id":"w1"}))
        .await
        .unwrap();
    assert!(
        refused.is_error && refused.text.contains("manually"),
        "{}",
        refused.text
    );
    assert!(
        queue
            .accept_builder("old", "w1", workers, session.hub())
            .is_err()
    );
    assert!(
        queue
            .accept_builder(&view.token, "w2", workers, session.hub())
            .is_err()
    );
    let path = world.project.join("manual.txt");
    assert!(!path.exists());
    let applied = queue
        .accept_builder(&view.token, "w1", workers, session.hub())
        .unwrap();
    assert_eq!(applied.jobs[0].state, JobState::Accepted);
    queue.check_session_change().unwrap();
    let (_, next) = queue
        .start(replacement, workers.clone(), session.hub().clone())
        .unwrap();
    next.await.unwrap();
    assert_eq!(queue.view(session.hub()).jobs[0].state, JobState::Done);
    assert_eq!(std::fs::read_to_string(path).unwrap().trim(), "proposed");
    assert!(
        queue
            .accept_builder(&view.token, "w1", workers, session.hub())
            .is_err()
    );
    session.close().await;
}

#[tokio::test]
async fn queued_builder_decline_releases_run_completion() {
    use harness_contracts::{QueueAction, QueueTask, RunPhase};
    use harness_core::mcp::ToolHandler;
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let script=[
        "plan: playbooks/feature.md".to_owned(),
        call("begin_stage",json!({"journey":"something-new","stage":"feature","run":"decision","check":"preserve pending work"})),
    ].join("\n");
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let queue = session.hub().work_queue();
    let action = QueueAction::Start {
        token: queue.view(session.hub()).token,
        minutes: 1,
        parallel: 1,
        tasks: vec![QueueTask {
            after: None,
            role: Role::Builder,
            brief: "Create a file named pending.txt containing exactly the text: proposed".into(),
        }],
    };
    let (view, finished) = queue
        .start(action, session.workers().clone(), session.hub().clone())
        .unwrap();
    finished.await.unwrap();
    session.send(&call("end_run", json!({}))).await.unwrap();
    assert_eq!(session.hub().state().phase, RunPhase::Begun);
    queue.decline_builder(&view.token, "w1").unwrap();
    let end = session.hub().call("end_run", json!({})).await;
    assert!(!end.is_error, "{}", end.text);
    session.hub().turn_ended();
    assert_eq!(session.hub().state().phase, RunPhase::Ended);
    assert!(!world.project.join("pending.txt").exists());
    session.close().await;
}

#[tokio::test]
async fn graph_retry_requires_a_live_task_after_provider_switch() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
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
    ]
    .join("\n");
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let id = session.id();
    let live_view = session.view().unwrap();
    assert!(live_view.workers[0].can_restart);
    let live = live_view.graph.unwrap();
    assert!(live[0].retry);
    assert_eq!(live[1].waiting, ["a"]);
    session.close().await;
    let stored = harness_core::session::stored_view(&deps, &id)
        .unwrap()
        .graph
        .unwrap();
    assert!(!stored[0].retry);
    let reopened = ThreadSession::switch_main_agent(deps, &id, "other", None).unwrap();
    let reopened_view = reopened.view().unwrap();
    assert!(!reopened_view.workers[0].can_restart);
    let graph = reopened_view.graph.unwrap();
    assert_eq!(graph[0].status, "failed");
    assert!(!graph[0].retry);
    assert_eq!(graph[1].waiting, ["a"]);
    reopened.close().await;
}

#[tokio::test]
async fn historical_worker_cannot_retry_a_replaced_graph_task() {
    let world = World::new();
    let deps = world
        .harness(|settings| settings.workers.max_parallel = 1)
        .await;
    let plan = |text: &str| {
        call(
            "write_task_list",
            json!({"items":[
                {"id":"a","text":text},{"id":"b","text":"Next","dependsOn":["a"]}
            ]}),
        )
    };
    let script = [
        plan("Original"),
        call(
            "delegate",
            json!({"role":"reader","brief":"say original","group":"a"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (mut session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let original = session.view().unwrap();
    assert!(original.workers[0].can_restart);
    assert_eq!(original.graph.unwrap()[0].status, "completed");
    session.send(&plan("Replacement")).await.unwrap();
    let workers = session.workers().clone();
    let replacement = session.view().unwrap();
    let result = workers.restart("w1", None);
    assert!(result.is_err(), "historical retry started: {result:?}");
    assert!(!replacement.workers[0].can_restart);
    assert_eq!(workers.all().len(), 1);
    assert_eq!(session.view().unwrap().graph.unwrap()[1].waiting, ["a"]);
    let current = workers
        .delegate_task(
            "reader",
            "say replacement",
            None,
            Some("a".into()),
            Default::default(),
        )
        .unwrap();
    workers.wait(std::slice::from_ref(&current.id)).await;
    let view = session.view().unwrap();
    assert!(!view.workers[0].can_restart);
    assert!(view.workers[1].can_restart);
    assert!(view.graph.unwrap()[1].waiting.is_empty());
    assert!(workers.restart("w1", None).is_err());
    let again = workers.restart(&current.id, None).unwrap();
    let rows = workers.wait(std::slice::from_ref(&again.id)).await;
    assert_eq!(
        rows[0].as_ref().unwrap().report.as_deref(),
        Some("replacement")
    );

    let blocker = workers.delegate("reader", "wait").unwrap();
    let running = workers
        .wait_until(
            std::slice::from_ref(&blocker.id),
            Duration::from_secs(10),
            |rows| rows[0].as_ref().unwrap().state == WorkerState::Running,
        )
        .await;
    assert_eq!(running[0].as_ref().unwrap().state, WorkerState::Running);
    let queued = workers.restart(&again.id, None).unwrap();
    assert_eq!(queued.state, WorkerState::Queued);
    session.send(&plan("Third task")).await.unwrap();
    workers.stop(&blocker.id).unwrap();
    let rows = workers.wait(std::slice::from_ref(&queued.id)).await;
    let refused = rows[0].as_ref().unwrap();
    assert_eq!(refused.state, WorkerState::Failed);
    assert!(
        refused
            .report
            .as_deref()
            .unwrap()
            .contains("no longer owns task a")
    );
    assert!(!world.entries(&session).iter().any(
        |entry| matches!(&entry.event,ThreadEvent::WorkerStarted{worker,..} if worker==&queued.id)
    ));
    assert_eq!(session.view().unwrap().graph.unwrap()[1].waiting, ["a"]);
    session.close().await;
}

#[tokio::test]
async fn retry_checks_the_latest_prerequisites_before_starting_a_worker() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let plan = |status: &str| {
        call(
            "write_task_list",
            json!({"items":[{"id":"a","text":"First","status":status},{"id":"b","text":"Next","dependsOn":["a"]}]}),
        )
    };
    let script = [
        plan("completed"),
        call(
            "delegate",
            json!({"role":"reader","brief":"say done","group":"b"}),
        ),
        call("wait_workers", json!({"ids":["w1"]})),
        plan("pending"),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let workers = session.workers();
    assert!(!session.view().unwrap().workers[0].can_restart);
    let error = workers.restart("w1", None).unwrap_err();
    assert!(error.contains("b waits for a"), "{error}");
    assert_eq!(workers.all().len(), 1);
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
    assert!(prompts().contains("The task list as it stands:\n- [pending] First\n- [pending] Next"));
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
