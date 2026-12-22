//! U9 ground truth: the beta's run rules, driven by the scripted fake agent in a scratch git
//! repository, with every decision in the thread's ledger. One test per rule.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use harness_acp::schema as acp;
use harness_acp::{AgentConnection, AgentEvent};
use harness_contracts::{Decision, GateSettings, ProviderDefinition, RunPhase, ThreadEvent, Trust};
use harness_core::ledger::{Thread, ThreadStore};
use harness_core::mcp::{McpServer, McpSession};
use harness_core::run_gate::{AskFuture, Asker, RunConfig, RunGate, RunHub, TurnCheck};
use tokio::sync::mpsc;

/// Answers cards from a script, and remembers the questions.
#[derive(Default)]
struct ScriptedAsker {
    answers: Mutex<VecDeque<String>>,
    asked: Mutex<Vec<String>>,
}

impl Asker for ScriptedAsker {
    fn ask(&self, question: String, _options: Vec<String>) -> AskFuture {
        self.asked.lock().unwrap().push(question);
        // Unscripted cards are allowed, so the run-rule scenes at trust Ask me read plainly.
        let answer = self
            .answers
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| "Allow".to_owned());
        Box::pin(async move { answer })
    }
}

struct Scene {
    _home: tempfile::TempDir,
    project: PathBuf,
    thread: Arc<Mutex<Thread>>,
    hub: RunHub,
    asker: Arc<ScriptedAsker>,
    agent: AgentConnection,
    events: mpsc::UnboundedReceiver<AgentEvent>,
    session: acp::SessionId,
    _mcp: McpServer,
    _mcp_session: McpSession,
}

fn git(project: &Path, args: &[&str]) {
    let status = Command::new("git")
        .arg("-C")
        .arg(project)
        .args(["-c", "user.name=t", "-c", "user.email=t@example.test"])
        .args(args)
        .status()
        .unwrap();
    assert!(status.success(), "git {args:?}");
}

impl Scene {
    /// Spec 72: the beta's run rules hold at trust Ask me only.
    async fn new() -> Self {
        Self::with_trust(Trust::Ask).await
    }

    async fn with_trust(trust: Trust) -> Self {
        let home = tempfile::tempdir().unwrap();
        let project = home.path().join("project");
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::write(project.join("src").join("lib.txt"), "one\n").unwrap();
        git(&project, &["init", "-q"]);
        git(&project, &["add", "."]);
        git(&project, &["commit", "-q", "-m", "start"]);

        let work = home.path().join("beta").join("skills").join("work");
        std::fs::create_dir_all(work.join("playbooks")).unwrap();
        std::fs::create_dir_all(work.join("tools")).unwrap();
        for tool in ["deslop", "no-comments"] {
            std::fs::write(
                work.join("tools").join(format!("{tool}.md")),
                format!("# {tool}"),
            )
            .unwrap();
        }
        for stage in ["feature", "bug-fix", "investigation", "pause-safely"] {
            std::fs::write(
                work.join("playbooks").join(format!("{stage}.md")),
                format!("# {stage}"),
            )
            .unwrap();
        }

        let store = ThreadStore::new(home.path().join("threads"));
        let thread = Arc::new(Mutex::new(store.create("gate", "fake", None).unwrap()));
        let ledger = Arc::clone(&thread);
        let record = Arc::new(move |event: ThreadEvent| {
            ledger.lock().unwrap().append(event).unwrap();
        });
        let asker = Arc::new(ScriptedAsker::default());
        let gate = RunGate::open(RunConfig {
            project: project.clone(),
            work_skill: work,
            // These scenes test the rules for a main agent that does the work itself.
            settings: GateSettings {
                orchestrate_only: false,
                ..GateSettings::default()
            },
            trust,
            home: Default::default(),
        })
        .unwrap();
        let hub = RunHub::new(gate, record, asker.clone());

        let mcp = McpServer::start(&Default::default()).await.unwrap();
        let mcp_session = mcp.register(Arc::new(hub.clone())).unwrap();
        let definition = ProviderDefinition {
            id: "fake".into(),
            command: env!("CARGO_BIN_EXE_harness-fake-agent").into(),
            args: Vec::new(),
            env: Default::default(),
            login_hint: None,
        };
        let (events_tx, events) = mpsc::unbounded_channel();
        let agent = AgentConnection::spawn(&definition, Arc::new(hub.clone()), events_tx).unwrap();
        agent.initialize().await.unwrap();
        let session = agent
            .new_session(&project, vec![mcp.acp_server(&mcp_session)])
            .await
            .unwrap()
            .session_id;
        Self {
            _home: home,
            project,
            thread,
            hub,
            asker,
            agent,
            events,
            session,
            _mcp: mcp,
            _mcp_session: mcp_session,
        }
    }

    /// One turn. Plans in its updates reach the gate, as the session loop will pass them.
    async fn say(&mut self, text: &str) -> String {
        self.agent.prompt(&self.session, text).await.unwrap();
        let mut reply = String::new();
        while let Ok(event) = self.events.try_recv() {
            match event.notification.update {
                acp::SessionUpdate::Plan(_) => {
                    self.hub.plan_written();
                }
                acp::SessionUpdate::AgentMessageChunk(chunk) => {
                    if let acp::ContentBlock::Text(text) = chunk.content {
                        reply.push_str(&text.text);
                    }
                }
                _ => {}
            }
        }
        reply
    }

    async fn tool(&mut self, tool: &str, arguments: serde_json::Value) -> String {
        self.say(&format!(
            "Call the tool {tool} of the MCP server named harness with arguments {arguments}"
        ))
        .await
    }

    fn file(&self, relative: &str) -> PathBuf {
        relative
            .split('/')
            .fold(self.project.clone(), |path, part| path.join(part))
    }

    /// The gate events in the ledger, as (rule, decision).
    fn gate_log(&self) -> Vec<(String, Decision, String)> {
        self.thread
            .lock()
            .unwrap()
            .replay()
            .unwrap()
            .into_iter()
            .filter_map(|entry| match entry.event {
                ThreadEvent::Gate {
                    rule,
                    decision,
                    reason,
                    ..
                } => Some((rule, decision, reason)),
                _ => None,
            })
            .collect()
    }
}

#[tokio::test]
async fn rule_19_no_file_changes_before_the_run_begins_except_evidence() {
    let mut scene = Scene::new().await;
    let code = scene.file("src/new.txt");
    let reply = scene.say(&format!("write {}", code.display())).await;
    assert_eq!(reply, "permission refused");
    assert!(!code.exists());

    let evidence = scene.file(".agent-os/evidence/notes.md");
    let reply = scene.say(&format!("write {}", evidence.display())).await;
    assert_eq!(reply, "write done");
    assert!(evidence.exists());

    let log: Vec<_> = scene
        .gate_log()
        .into_iter()
        .filter(|(rule, ..)| rule == "edit")
        .collect();
    assert_eq!(log[0].0, "edit");
    assert_eq!(log[0].1, Decision::Refused);
    assert!(
        log[0]
            .2
            .starts_with("This run has not begun, so no file may change yet.")
    );
    assert_eq!(log[1].1, Decision::Allowed);
}

#[tokio::test]
async fn begin_needs_the_task_list_first_then_code_may_change() {
    let mut scene = Scene::new().await;
    let args =
        serde_json::json!({"journey": "something-new", "stage": "feature", "run": "add-thing"});
    let reply = scene.tool("begin_stage", args.clone()).await;
    assert!(
        reply.starts_with("The playbook steps are not in the task list yet."),
        "{reply}"
    );

    scene.say("plan: playbooks/feature.md; build it").await;
    let reply = scene.tool("begin_stage", args).await;
    assert!(reply.starts_with("stage begun."), "{reply}");
    assert!(scene.file(".agent-os/evidence/add-thing").is_dir());

    let code = scene.file("src/new.txt");
    assert_eq!(
        scene.say(&format!("write {}", code.display())).await,
        "write done"
    );
    let state = scene.hub.state();
    assert_eq!(state.phase, RunPhase::Begun);
    assert!(state.edited);
}

#[tokio::test]
async fn an_orchestrating_main_agent_hands_code_to_builders_but_writes_evidence() {
    let mut scene = Scene::new().await;
    scene.hub.set_settings(GateSettings::default()).unwrap();
    scene.say("plan: playbooks/feature.md; build it").await;
    let args =
        serde_json::json!({"journey": "something-new", "stage": "feature", "run": "add-thing"});
    let reply = scene.tool("begin_stage", args).await;
    assert!(reply.starts_with("stage begun."), "{reply}");

    let code = scene.file("src/new.txt");
    let reply = scene.say(&format!("write {}", code.display())).await;
    assert!(!code.exists(), "{reply}");
    let log = scene.gate_log();
    let (_, decision, reason) = log.last().unwrap();
    assert_eq!(*decision, Decision::Refused);
    assert!(
        reason.contains("go to a builder through delegate"),
        "{reason}"
    );

    let evidence = scene.file(".agent-os/evidence/add-thing/notes.md");
    assert_eq!(
        scene.say(&format!("write {}", evidence.display())).await,
        "write done"
    );
}

#[tokio::test]
async fn rule_20_baseline_stages_need_a_baseline_in_the_runs_folder() {
    let mut scene = Scene::new().await;
    scene.say("plan: playbooks/bug-fix.md").await;
    let reply = scene
        .tool(
            "begin_stage",
            serde_json::json!({"journey": "it-is-broken", "stage": "bug-fix", "run": "fix-it"}),
        )
        .await;
    assert!(reply.contains("needs a baseline"), "{reply}");

    std::fs::write(scene.file("repro.txt"), "fails").unwrap();
    let reply = scene
        .tool(
            "begin_stage",
            serde_json::json!({"journey": "it-is-broken", "stage": "bug-fix", "run": "fix-it", "baseline": "repro.txt"}),
        )
        .await;
    assert!(
        reply.contains("is not in the run's evidence folder"),
        "{reply}"
    );
    std::fs::remove_file(scene.file("repro.txt")).unwrap();

    let baseline = scene.file(".agent-os/evidence/fix-it/baseline");
    std::fs::create_dir_all(&baseline).unwrap();
    std::fs::write(baseline.join("repro.txt"), "fails").unwrap();
    let reply = scene
        .tool(
            "begin_stage",
            serde_json::json!({"journey": "it-is-broken", "stage": "bug-fix", "run": "fix-it", "baseline": ".agent-os/evidence/fix-it/baseline"}),
        )
        .await;
    assert!(reply.starts_with("stage begun."), "{reply}");
    let rules: Vec<String> = scene
        .gate_log()
        .into_iter()
        .map(|(rule, ..)| rule)
        .collect();
    assert_eq!(rules, ["baseline", "baseline", "begin"]);
}

#[tokio::test]
async fn rule_21_a_change_before_the_run_began_must_be_undone_first() {
    let mut scene = Scene::new().await;
    scene.say("plan: playbooks/feature.md").await;
    std::fs::write(scene.file("src/lib.txt"), "changed early\n").unwrap();
    let args = serde_json::json!({"journey": "something-new", "stage": "feature", "run": "early"});
    let reply = scene.tool("begin_stage", args.clone()).await;
    assert!(
        reply.starts_with("A file changed before this run began."),
        "{reply}"
    );

    git(&scene.project, &["checkout", "--", "src/lib.txt"]);
    let reply = scene.tool("begin_stage", args).await;
    assert!(reply.starts_with("stage begun."), "{reply}");
}

#[tokio::test]
async fn rule_22_a_turn_ends_only_with_a_current_report_after_two_follow_ups() {
    let mut scene = Scene::new().await;
    scene.say("plan: playbooks/feature.md").await;
    scene
        .tool(
            "begin_stage",
            serde_json::json!({"journey": "something-new", "stage": "feature", "run": "report"}),
        )
        .await;
    let code = scene.file("src/new.txt");
    scene.say(&format!("write {}", code.display())).await;

    // Spec 40: a run that changed code first needs the cleanup tools and a reviewer.
    match scene.hub.turn_ended() {
        TurnCheck::FollowUp(text) => assert!(
            text.contains("tools/deslop.md, tools/no-comments.md, a reviewer"),
            "{text}"
        ),
        other => panic!("expected a follow-up, got {other:?}"),
    }
    let reply = scene.tool("end_run", serde_json::json!({})).await;
    assert!(reply.starts_with("This run changed code."), "{reply}");
    scene
        .tool(
            "read_playbook",
            serde_json::json!({"path": "tools/deslop.md"}),
        )
        .await;
    scene
        .tool(
            "read_playbook",
            serde_json::json!({"path": "tools/no-comments.md"}),
        )
        .await;
    match scene.hub.turn_ended() {
        TurnCheck::FollowUp(text) => assert!(text.contains("needs: a reviewer."), "{text}"),
        other => panic!("expected a follow-up, got {other:?}"),
    }
    scene.hub.reviewer_started();
    scene.hub.reviewer_completed();

    // Two follow-ups are spent; the third unmet end gives up, naming the report.
    match scene.hub.turn_ended() {
        TurnCheck::GiveUp(text) => {
            assert!(text.contains("has no current evidence report"), "{text}");
            assert!(text.contains("evidence-and-pr.md"), "{text}");
        }
        other => panic!("expected the turn to give up, got {other:?}"),
    }

    let reply = scene.tool("end_run", serde_json::json!({})).await;
    assert!(reply.starts_with("This run changed files and has no current evidence report."));

    let summary = scene.file(".agent-os/evidence/report/summary.md");
    let report = serde_json::json!({
        "claims": [{"claim":"file written", "verdict":"VERIFIED", "check":"read new.txt", "treatment":{"text":"actual.txt"}}],
        "review":{"mode":"independent", "result":"checked the file contents"}
    });
    std::fs::copy(&code, summary.with_file_name("actual.txt")).unwrap();
    std::fs::write(summary.with_file_name("evidence.json"), report.to_string()).unwrap();
    assert_eq!(
        scene.say(&format!("write {}", summary.display())).await,
        "write done"
    );
    assert_eq!(scene.hub.turn_ended(), TurnCheck::Done);
    assert_eq!(scene.hub.state().phase, RunPhase::Ended);
    let ended = scene
        .thread
        .lock()
        .unwrap()
        .replay()
        .unwrap()
        .iter()
        .any(|entry| matches!(&entry.event, ThreadEvent::RunEnded { run } if run == "report"));
    assert!(ended);
}

#[tokio::test]
async fn rule_23_risky_commands_wait_for_lucas() {
    let mut scene = Scene::with_trust(Trust::Standard).await;
    scene
        .asker
        .answers
        .lock()
        .unwrap()
        .extend(["Refuse".to_owned(), "Allow".to_owned()]);

    assert_eq!(scene.say("run git status").await, "ran: git status");
    assert_eq!(scene.say("run git merge main").await, "permission refused");
    assert_eq!(
        scene.say("run gh pr merge 3 --squash").await,
        "ran: gh pr merge 3 --squash"
    );
    assert_eq!(scene.asker.asked.lock().unwrap().len(), 2);

    let decisions: Vec<(String, Decision)> = scene
        .gate_log()
        .into_iter()
        .map(|(rule, decision, _)| (rule, decision))
        .collect();
    assert_eq!(
        decisions,
        [
            ("confirm".to_owned(), Decision::Asked),
            ("confirm".to_owned(), Decision::Refused),
            ("confirm".to_owned(), Decision::Asked),
            ("confirm".to_owned(), Decision::Allowed),
        ]
    );
}

#[tokio::test]
async fn rule_24_every_decision_and_tool_call_is_in_the_ledger() {
    let mut scene = Scene::new().await;
    scene
        .tool(
            "read_playbook",
            serde_json::json!({"path": "playbooks/feature.md"}),
        )
        .await;
    let code = scene.file("src/new.txt");
    scene.say(&format!("write {}", code.display())).await;

    let entries = scene.thread.lock().unwrap().replay().unwrap();
    let tool_use = entries.iter().find_map(|entry| match &entry.event {
        ThreadEvent::ToolUse { tool, result, .. } => Some((tool.clone(), result.clone())),
        _ => None,
    });
    assert_eq!(
        tool_use,
        Some(("read_playbook".to_owned(), "# feature".to_owned()))
    );
    let refusal = scene.gate_log().pop().unwrap();
    assert_eq!(refusal.1, Decision::Refused);
    assert!(!refusal.2.is_empty());
}

#[tokio::test]
async fn rule_47_trust_ask_waits_for_every_change_and_command() {
    let mut scene = Scene::with_trust(Trust::Ask).await;
    scene
        .asker
        .answers
        .lock()
        .unwrap()
        .extend(["Allow".to_owned(), "Refuse".to_owned()]);

    assert_eq!(scene.say("run git status").await, "ran: git status");
    let evidence = scene.file(".agent-os/evidence/notes.md");
    assert_eq!(
        scene.say(&format!("write {}", evidence.display())).await,
        "permission refused"
    );
    assert!(!evidence.exists());
    // The run rules come first: a refused change never reaches a card.
    let code = scene.file("src/new.txt");
    assert_eq!(
        scene.say(&format!("write {}", code.display())).await,
        "permission refused"
    );
    assert_eq!(scene.asker.asked.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn rule_47_trust_full_asks_nothing_and_needs_no_run() {
    let mut scene = Scene::with_trust(Trust::Full).await;
    assert_eq!(scene.say("run git merge main").await, "ran: git merge main");
    let code = scene.file("src/new.txt");
    assert_eq!(
        scene.say(&format!("write {}", code.display())).await,
        "write done"
    );
    assert!(scene.asker.asked.lock().unwrap().is_empty());
}

#[tokio::test]
async fn auto_permits_direct_edits_but_requires_verification_before_completion() {
    let mut scene = Scene::with_trust(Trust::Standard).await;
    scene.hub.set_settings(GateSettings::default()).unwrap();
    // No run begun, no task list, orchestration and plan-first on: a change still goes.
    let code = scene.file("src/new.txt");
    assert_eq!(
        scene.say(&format!("write {}", code.display())).await,
        "write done"
    );
    assert!(scene.hub.state().edited);
    assert_eq!(scene.hub.plan_refusal("builder"), None);
    assert!(matches!(scene.hub.turn_ended(), TurnCheck::FollowUp(_)));
    assert!(scene.hub.state().quality_issue.is_some());
    assert!(scene.asker.asked.lock().unwrap().is_empty());
    let status = scene.tool("gate_status", serde_json::json!({})).await;
    assert!(
        status.contains("Code changed without a registered run"),
        "{status}"
    );

    // Ask me brings the run rules back from the next decision on.
    scene.hub.set_trust(Trust::Ask);
    let other = scene.file("src/other.txt");
    assert_eq!(
        scene.say(&format!("write {}", other.display())).await,
        "permission refused"
    );
    assert!(scene.hub.plan_refusal("builder").is_some());
}

#[tokio::test]
async fn rule_72_a_run_that_changed_nothing_ends_quietly() {
    let mut scene = Scene::new().await;
    scene.say("plan: playbooks/investigation.md").await;
    scene
        .tool(
            "begin_stage",
            serde_json::json!({"journey": "something-new", "stage": "investigation", "run": "look"}),
        )
        .await;
    assert_eq!(scene.hub.turn_ended(), TurnCheck::Done);
    assert_eq!(scene.hub.state().phase, RunPhase::Ended);
}
