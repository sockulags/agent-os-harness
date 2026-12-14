//! U10 ground truth: a scripted investigation with the fake agent as main agent, then a
//! restart of Harness and the thread going on.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::{Duration, Instant};

use harness_contracts::{
    AgentOsSettings, CapabilityMatrix, CheckId, CheckResult, CheckStatus, ProviderDefinition,
    ProviderReport, ProviderStatus, RunPhase, Settings, ThreadChoice, ThreadEvent, Trust,
};
use harness_contracts::{ContextUse, LiveText, ThreadItem};
use harness_core::mcp::McpServer;
use harness_core::session::{self, SessionDeps, SessionError, ThreadSession, main_agent_choices};

fn fake(state: &Path) -> ProviderDefinition {
    ProviderDefinition {
        id: "fake".into(),
        command: env!("CARGO_BIN_EXE_harness-fake-agent").into(),
        args: Vec::new(),
        env: [("FAKE_ACP_STATE".to_owned(), state.display().to_string())]
            .into_iter()
            .collect(),
        login_hint: None,
    }
}

fn report(provider: &str, gate_mode: Option<&str>, mcp: CheckStatus) -> ProviderReport {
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
        gate_mode: gate_mode.map(str::to_owned),
        models: Vec::new(),
        default_model: None,
        thought_levels: Vec::new(),
        default_thought_level: None,
        checks: vec![CheckResult {
            id: CheckId::McpTool,
            title: CheckId::McpTool.title().into(),
            status: mcp,
            detail: String::new(),
            ms: None,
        }],
        peak_memory_bytes: None,
        cpu_time_ms: None,
    }
}

fn matrix(reports: Vec<ProviderReport>) -> CapabilityMatrix {
    CapabilityMatrix {
        date: "2026-12-08".into(),
        os: std::env::consts::OS.into(),
        harness_version: "test".into(),
        providers: reports,
    }
}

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
        std::fs::create_dir_all(work.join("playbooks")).unwrap();
        std::fs::write(work.join("SKILL.md"), "# work\nThe beta's work skill.").unwrap();
        std::fs::write(
            work.join("playbooks").join("investigation.md"),
            "# investigation\nLook before you change.",
        )
        .unwrap();
        let project = root.path().join("e-forms");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("README.md"), "e-forms\n").unwrap();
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
                Command::new("git")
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

    /// A fresh Harness: its own MCP server, as after a restart.
    async fn harness(&self) -> SessionDeps {
        let settings = Settings {
            agent_os: AgentOsSettings {
                path: Some(self.beta.display().to_string()),
                ..AgentOsSettings::default()
            },
            ..Settings::default()
        };
        SessionDeps {
            home: self.root.path().join("home"),
            mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
            settings,
            providers: vec![fake(&self.agent_state)],
            probe: Some(matrix(vec![report(
                "fake",
                Some("default"),
                CheckStatus::Pass,
            )])),
            notify: None,
            live: None,
        }
    }
}

const INVESTIGATION: &str = r#"plan: playbooks/investigation.md; look around; answer
Call the tool begin_stage of the MCP server named harness with arguments {"journey": "something-new", "stage": "investigation", "run": "look"}
Call the tool read_playbook of the MCP server named harness with arguments {"path": "playbooks/investigation.md"}
Remember this codeword for later: KIWI.
say The form has three fields.
Call the tool end_run of the MCP server named harness with arguments {}"#;

#[tokio::test]
async fn a_scripted_investigation_runs_to_its_end_and_resumes_after_a_restart() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, outcome) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        INVESTIGATION,
    )
    .await
    .unwrap();
    assert_eq!(outcome.stop_reason, "end_turn");
    assert_eq!(outcome.missing, None);
    let id = session.id();

    let state = session.hub().state();
    assert_eq!(state.phase, RunPhase::Ended);
    assert_eq!(state.run.as_deref(), Some("look"));
    assert_eq!(state.stages, ["investigation"]);

    let thread = deps.store().open(&id).unwrap();
    let events: Vec<ThreadEvent> = thread
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    assert!(matches!(&events[0], ThreadEvent::UserMessage { text, .. } if text == INVESTIGATION));
    assert!(
        matches!(&events[1], ThreadEvent::SessionStarted { mode: Some(mode), .. } if mode == "default")
    );
    let tools: Vec<&str> = events
        .iter()
        .filter_map(|event| match event {
            ThreadEvent::ToolUse { tool, .. } => Some(tool.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(tools, ["begin_stage", "read_playbook", "end_run"]);
    assert!(
        events
            .iter()
            .any(|event| matches!(event, ThreadEvent::Plan { entries, .. } if entries.len() == 3))
    );
    assert!(events.iter().any(
        |event| matches!(event, ThreadEvent::StageBegun { stage, .. } if stage == "investigation")
    ));
    assert!(events.iter().any(|event| matches!(event, ThreadEvent::AgentMessage { text } if text.contains("The form has three fields."))));
    let tail = &events[events.len() - 2..];
    assert!(
        matches!(&tail[0], ThreadEvent::TurnEnded { stop_reason } if stop_reason == "end_turn")
    );
    assert!(matches!(&tail[1], ThreadEvent::RunEnded { run } if run == "look"));

    // The first prompt was the preamble, the work skill, then the message.
    let sent = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect::<String>();
    let preamble = sent
        .find("Harness runs the agent-os beta's gate itself")
        .unwrap();
    let skill = sent.find("The beta's work skill.").unwrap();
    let message = sent.find("plan: playbooks/investigation.md").unwrap();
    assert!(preamble < skill && skill < message);

    // Spec 28: the agent stops when idle, and comes back with session/load.
    let idle = Duration::from_secs(deps.settings.agents.idle_stop_seconds);
    assert!(!session.stop_if_idle(Instant::now()).await);
    assert!(session.stop_if_idle(Instant::now() + idle).await);
    assert!(!session.agent_running());
    let outcome = session.send("say still here").await.unwrap();
    assert_eq!(outcome.missing, None);
    assert!(session.agent_running());
    let saved = session.hub().state();
    assert_eq!(
        saved.phase,
        RunPhase::Open,
        "a new message after an ended run opens a new one"
    );
    session.close().await;

    // Spec 26: Harness restarts; the thread list shows the thread and it goes on.
    let deps = world.harness().await;
    let listed = deps.store().list().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, id);
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    assert_eq!(session.hub().state(), saved);
    assert!(!session.agent_running());
    session
        .send("What was the codeword I asked you to remember?\nCall the tool gate_status of the MCP server named harness")
        .await
        .unwrap();
    let events: Vec<ThreadEvent> = deps
        .store()
        .open(&id)
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    let last_reply = events
        .iter()
        .rev()
        .find_map(|event| match event {
            ThreadEvent::AgentMessage { text } => Some(text.clone()),
            _ => None,
        })
        .unwrap();
    assert!(last_reply.starts_with("KIWI"), "{last_reply}");
    assert!(
        last_reply.contains("Direct edits need no plan approval"),
        "{last_reply}"
    );
    assert_eq!(
        events
            .iter()
            .filter(|event| matches!(event, ThreadEvent::SessionStarted { .. }))
            .count(),
        1,
        "the restart loaded the session instead of starting a new one"
    );
    session.close().await;
}

#[path = "session/decisions.rs"]
mod decisions;

#[tokio::test]
async fn at_auto_a_begun_run_stays_open_without_follow_ups_until_it_ends() {
    let world = World::new();
    let deps = world.harness().await;
    let message = r#"plan: playbooks/investigation.md
Call the tool begin_stage of the MCP server named harness with arguments {"journey": "something-new", "stage": "investigation", "run": "open"}"#;
    let (session, outcome) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    assert_eq!(outcome.missing, None);
    let events: Vec<ThreadEvent> = deps
        .store()
        .open(&session.id())
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    let turns = events
        .iter()
        .filter(|event| matches!(event, ThreadEvent::TurnEnded { .. }))
        .count();
    assert_eq!(turns, 1, "no follow-ups at trust Auto (spec 72)");
    let id = session.id();
    session.close().await;

    // After a restart the begun run is still open, and ends when the agent says so.
    let deps = world.harness().await;
    let mut session = ThreadSession::open(deps, &id).unwrap();
    let state = session.hub().state();
    assert_eq!(
        (state.phase, state.run.as_deref()),
        (RunPhase::Begun, Some("open"))
    );
    let outcome = session
        .send("Call the tool end_run of the MCP server named harness with arguments {}")
        .await
        .unwrap();
    assert_eq!(outcome.missing, None);
    assert_eq!(session.hub().state().phase, RunPhase::Ended);
    session.close().await;
}

#[tokio::test]
async fn spec_76_show_html_survives_restart_and_reports_errors_once() {
    let world = World::new();
    let deps = world.harness().await;
    let message = r#"Call the tool show_html of the MCP server named harness with arguments {"title":"Sales", "html":"<p>chart</p>", "height":300}"#;
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    let thread = session.id();
    session.close().await;
    let view = harness_core::session::stored_view(&deps, &thread).unwrap();
    let id = view
        .items
        .windows(2)
        .find_map(|pair| match pair {
            [
                harness_contracts::ThreadItem::Render {
                    id,
                    title,
                    height: 300,
                    ..
                },
                harness_contracts::ThreadItem::Agent { .. },
            ] if title == "Sales" => Some(id.clone()),
            _ => None,
        })
        .expect("the page is directly above the reply");
    let mut session = ThreadSession::open(deps, &thread).unwrap();
    session.hub().record(ThreadEvent::RenderLog {
        id,
        lines: vec!["sales_chart_failed".into()],
    });
    session.send("check the chart").await.unwrap();
    session.send("next message").await.unwrap();
    let sent = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect::<String>();
    assert_eq!(sent.matches("sales_chart_failed").count(), 1);
    session.close().await;
}

#[tokio::test]
async fn spec_75_show_media_puts_the_files_in_the_thread_on_their_own() {
    let world = World::new();
    let deps = world.harness().await;
    std::fs::write(world.project.join("shot.png"), b"png").unwrap();
    let message = r#"Call the tool show_media of the MCP server named harness with arguments {"paths": ["shot.png", "gone.png"]}"#;
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    let entries = deps.store().open(&session.id()).unwrap().replay().unwrap();
    let result = entries
        .iter()
        .find_map(|entry| match &entry.event {
            ThreadEvent::ToolUse { tool, result, .. } if tool == "show_media" => {
                Some(result.clone())
            }
            _ => None,
        })
        .unwrap();
    assert!(
        result.contains("Lucas sees 1") && result.contains("gone.png"),
        "{result}"
    );
    let view = harness_core::session::stored_view(&deps, &session.id()).unwrap();
    // It stays in view under the turn's reply, not inside the folded steps.
    let reply = view.items.iter().rev().find_map(|item| match item {
        harness_contracts::ThreadItem::Agent { media, .. } => Some(media),
        _ => None,
    });
    let shown = reply.is_some_and(|media| {
        media.iter().any(|group| {
            group
                .files
                .iter()
                .any(|file| file.path.ends_with("shot.png"))
        })
    });
    assert!(shown, "{:?}", view.items);
    session.close().await;
}

#[tokio::test]
async fn without_a_project_the_thread_runs_in_a_scratch_folder() {
    let world = World::new();
    let deps = world.harness().await;
    let (session, _) = ThreadSession::start(deps.clone(), "fake", None, "say hello")
        .await
        .unwrap();
    assert!(deps.home.join("scratch").join(session.id()).is_dir());
    session.close().await;
}

#[tokio::test]
async fn a_thread_does_not_start_without_agent_os_or_with_an_unfit_provider() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.settings.agent_os.path = None;
    let error = ThreadSession::start(deps.clone(), "fake", None, "hi")
        .await
        .err()
        .unwrap();
    assert!(matches!(error, SessionError::NoAgentOs));
    assert!(error.to_string().contains("agentOs.path"));

    let mut deps = world.harness().await;
    deps.probe = Some(matrix(vec![report("fake", None, CheckStatus::Pass)]));
    let error = ThreadSession::start(deps, "fake", None, "hi")
        .await
        .err()
        .unwrap();
    assert!(
        error
            .to_string()
            .contains("no mode in which Harness sees its writes"),
        "{error}"
    );
}

#[test]
fn the_picker_says_why_a_provider_cannot_be_main_agent() {
    let providers = vec![
        fake(Path::new(".")),
        ProviderDefinition {
            id: "nomcp".into(),
            ..fake(Path::new("."))
        },
        ProviderDefinition {
            id: "unprobed".into(),
            ..fake(Path::new("."))
        },
    ];
    let probe = matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("nomcp", Some("default"), CheckStatus::Fail),
    ]);
    let choices = main_agent_choices(Some(&probe), &providers);
    assert!(choices[0].available);
    assert_eq!(choices[0].mode.as_deref(), Some("default"));
    assert!(choices[1].reason.as_deref().unwrap().contains("MCP"));
    assert!(
        choices[2]
            .reason
            .as_deref()
            .unwrap()
            .contains("has not checked")
    );
}

#[tokio::test]
async fn spec_46_the_picked_model_and_thought_level_are_set_on_start_and_after_a_restart() {
    let world = World::new();
    let deps = world.harness().await;
    let (session, _) = ThreadSession::start_with(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "which model\nwhich effort",
        ThreadChoice {
            model: Some("strong".into()),
            thought_level: Some("high".into()),
            trust: Trust::Full,
        },
    )
    .await
    .unwrap();
    let id = session.id();
    let meta = deps.store().open(&id).unwrap().meta().clone();
    assert_eq!(meta.model.as_deref(), Some("strong"));
    assert_eq!(meta.thought_level.as_deref(), Some("high"));
    assert_eq!(meta.trust, Trust::Full);
    session.close().await;

    let deps = world.harness().await;
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    session.send("which model\nwhich effort").await.unwrap();
    session.close().await;
    let replies: Vec<String> = deps
        .store()
        .open(&id)
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .filter_map(|entry| match entry.event {
            ThreadEvent::AgentMessage { text } => Some(text),
            _ => None,
        })
        .filter(|text| text.starts_with("model:"))
        .collect();
    // The fake streams both answers as chunks of one message.
    assert_eq!(
        replies,
        ["model: strongeffort: high", "model: strongeffort: high"]
    );
}

#[tokio::test]
async fn spec_58_a_choice_made_in_the_thread_holds_from_the_next_turn() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, _) = ThreadSession::start_with(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "which model",
        ThreadChoice::default(),
    )
    .await
    .unwrap();
    let id = session.id();
    let picked = ThreadChoice {
        model: Some("strong".into()),
        thought_level: Some("high".into()),
        trust: Trust::Ask,
    };
    session.choice_slot().set(picked.clone());
    // The view shows the pick at once; the gate and the agent take it when the turn starts.
    let view = session.view().unwrap();
    assert_eq!(view.meta.model.as_deref(), Some("strong"));
    assert_eq!(view.meta.trust, Trust::Ask);
    assert_eq!(session.hub().trust(), Trust::Standard);

    session.send("which model\nwhich effort").await.unwrap();
    assert!(session.choice_slot().peek().is_none());
    assert_eq!(session.hub().trust(), Trust::Ask);
    session.close().await;

    let thread = deps.store().open(&id).unwrap();
    let meta = thread.meta().clone();
    assert_eq!(
        (meta.model, meta.thought_level, meta.trust),
        (picked.model, picked.thought_level, picked.trust)
    );
    let replies: Vec<String> = thread
        .replay()
        .unwrap()
        .into_iter()
        .filter_map(|entry| match entry.event {
            ThreadEvent::AgentMessage { text } => Some(text),
            _ => None,
        })
        .filter(|text| text.starts_with("model:"))
        .collect();
    assert_eq!(replies, ["model: standard", "model: strongeffort: high"]);
}

#[tokio::test]
async fn spec_68_attachments_reach_the_agent_and_its_media_and_diffs_reach_the_view() {
    use harness_contracts::{MediaKind, ThreadItem};
    let world = World::new();
    let deps = world.harness().await;
    std::fs::write(world.project.join("shot.png"), b"png").unwrap();
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say hello",
    )
    .await
    .unwrap();
    let attached = harness_core::media::save(&deps.home, "mine.png", b"png", 1).unwrap();
    session
        .send_with(
            "say look\nimage\nwhich images\ndiff README.md\nsay see shot.png and README.md",
            vec![attached.clone()],
        )
        .await
        .unwrap();
    let events: Vec<ThreadEvent> = deps
        .store()
        .open(&session.id())
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    assert!(events.iter().any(|event| matches!(
        event,
        ThreadEvent::UserMessage { attachments, .. } if attachments == std::slice::from_ref(&attached)
    )));
    assert!(
        events.iter().any(
            |event| matches!(event, ThreadEvent::AgentMessage { text } if text == "images: 1")
        )
    );

    let view = session.view().unwrap();
    let agent = |wanted: &str| {
        view.items
            .iter()
            .find_map(|item| match item {
                ThreadItem::Agent {
                    text, media, diffs, ..
                } if text == wanted => Some((media.clone(), diffs.clone())),
                _ => None,
            })
            .unwrap_or_else(|| panic!("{wanted} is in view: {:#?}", view.items))
    };
    let (media, diffs) = agent("see shot.png and README.md");
    // Spec 75: the image the agent sent earlier in the turn comes first under the reply.
    let names: Vec<String> = media
        .iter()
        .flat_map(|group| group.files.iter())
        .map(|file| {
            Path::new(&file.path)
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    assert_eq!(names, ["image.png", "shot.png", "README.md"]);
    assert_eq!(
        (diffs.len(), diffs[0].added, diffs[0].removed),
        (1, 2, 1),
        "{diffs:?}"
    );
    // The agent's own image is saved under ~/.harness/media and joins the message before it.
    let all_media: Vec<_> = view
        .items
        .iter()
        .flat_map(|item| match item {
            ThreadItem::Turn { items, .. } => items.clone(),
            other => vec![other.clone()],
        })
        .flat_map(|item| match item {
            ThreadItem::Agent { media, .. } => media,
            _ => Vec::new(),
        })
        .flat_map(|group| group.files)
        .collect();
    assert!(all_media.iter().any(|file| file.kind == MediaKind::Image
        && Path::new(&file.path).starts_with(deps.home.join("media"))));

    let stranger = harness_contracts::MediaFile {
        path: world.project.join("shot.png").display().to_string(),
        kind: MediaKind::Image,
        bytes: 3,
    };
    assert!(session.send_with("say hi", vec![stranger]).await.is_err());
    session.close().await;
}

#[tokio::test]
async fn spec_69_the_words_on_their_way_reach_the_view_before_the_ledger() {
    let world = World::new();
    let mut deps = world.harness().await;
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    while heard.try_recv().is_ok() {}
    let id = session.id();
    let words = session.live_slot();
    let canceller = session.canceller();
    let watch = async {
        let first = heard.recv().await.unwrap();
        let shared = session::live_words(&words);
        // The ledger does not hold the words yet, but it knows a turn is under way.
        let stored = session::stored_view(&deps, &id).unwrap();
        canceller.cancel();
        (first, shared, stored)
    };
    let (outcome, (first, shared, stored)) = tokio::join!(session.send("wait"), watch);
    outcome.unwrap();
    let waiting = LiveText {
        thought: false,
        text: "waiting".into(),
    };
    assert_eq!(first, waiting);
    assert_eq!(shared, Some(waiting));
    assert!(stored.turn_started_at.is_some());
    assert!(
        !stored
            .items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "waiting"))
    );

    let view = session.view().unwrap();
    assert_eq!(view.live, None);
    assert_eq!(view.turn_started_at, None);
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "waiting"))
    );
    session.close().await;
}

#[tokio::test]
async fn spec_71_the_context_meter_and_compact_start_a_fresh_session() {
    let world = World::new();
    let deps = world.harness().await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "context 1000 200000\ncontext 1500 200000\ncontext 90000 200000\nplan: read; fix\nsay first",
    )
    .await
    .unwrap();
    let id = session.id();
    let view = session.view().unwrap();
    assert_eq!(
        view.context,
        Some(ContextUse {
            used: 90_000,
            size: 200_000
        })
    );
    // A step under a hundredth of the window does not reach the ledger.
    let steps = deps
        .store()
        .entries(&id)
        .unwrap()
        .into_iter()
        .filter(|entry| matches!(entry.event, ThreadEvent::Context { .. }))
        .count();
    assert_eq!(steps, 2);
    session.close().await;

    let mut session = ThreadSession::compact(deps.clone(), &id).unwrap();
    assert_eq!(deps.store().meta(&id).unwrap().session_id, None);
    session.send("say second").await.unwrap();
    let view = session.view().unwrap();
    assert_eq!(view.context, None);
    assert!(view.items.iter().any(
        |item| matches!(item, ThreadItem::Compacted { provider, auto: false } if provider == "fake")
    ));
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "second"))
    );
    session.close().await;
}

#[tokio::test]
async fn spec_70_another_main_agent_takes_over_and_slash_names_a_playbook() {
    let world = World::new();
    let mut deps = world.harness().await;
    let mut other = fake(&world.agent_state);
    other.id = "other".into();
    deps.providers.push(other);
    deps.probe = Some(matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("other", Some("default"), CheckStatus::Pass),
    ]));
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say first",
    )
    .await
    .unwrap();
    let id = session.id();
    session.close().await;

    let mut session = ThreadSession::switch_main_agent(deps.clone(), &id, "other", None).unwrap();
    let meta = deps.store().meta(&id).unwrap();
    assert_eq!((meta.provider.as_str(), meta.session_id), ("other", None));
    session.send("say second").await.unwrap();
    let events: Vec<ThreadEvent> = deps
        .store()
        .entries(&id)
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    assert!(events.contains(&ThreadEvent::MainAgentChanged {
        from: "fake".into(),
        to: "other".into(),
    }));
    assert!(events.contains(&ThreadEvent::AgentMessage {
        text: "second".into()
    }));
    let view = session.view().unwrap();
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::AgentChanged { to, .. } if to == "other"))
    );
    session.close().await;

    let work = world.beta.join("skills").join("work");
    assert_eq!(
        session::expand_command("/investigation look at the form", &work),
        "Run the agent-os playbook `playbooks/investigation.md`: read it with read_playbook and follow it.\n\nlook at the form"
    );
    assert_eq!(
        session::expand_command("/nothing here", &work),
        "/nothing here"
    );
    assert_eq!(session::expand_command("/../x", &work), "/../x");
    let commands = session::playbook_commands(&deps);
    assert_eq!(commands[0].name, "investigation");
}

fn events(deps: &SessionDeps, id: &str) -> Vec<ThreadEvent> {
    deps.store()
        .entries(id)
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect()
}

#[tokio::test]
async fn parallel_agents_can_be_steered_and_cancelled_independently() {
    let world = World::new();
    let mut deps = world.harness().await;
    let state = world.root.path().join("second-agent");
    std::fs::create_dir_all(&state).unwrap();
    let mut second = fake(&state);
    second.id = "second".into();
    deps.providers.push(second);
    deps.probe = Some(matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("second", Some("default"), CheckStatus::Pass),
    ]));
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel();
    deps.live = Some(Arc::new(move |id: &str, _: &LiveText| {
        let _ = sent.send(id.to_owned());
    }));
    let (mut a, _) = ThreadSession::start(deps.clone(), "fake", None, "say first")
        .await
        .unwrap();
    let (mut b, _) = ThreadSession::start(deps.clone(), "second", None, "say second")
        .await
        .unwrap();
    let (aid, bid) = (a.id(), b.id());
    let cancel = a.canceller();
    let steer = b.steerer();
    while heard.try_recv().is_ok() {}
    let control = async {
        let one = heard.recv().await.unwrap();
        let two = heard.recv().await.unwrap();
        assert_ne!(one, two);
        assert!(one == aid || two == aid);
        assert!(one == bid || two == bid);
        cancel.cancel();
        assert!(steer.steer("only second".into(), vec![]).await);
    };
    let (first, second, ()) = tokio::join!(a.send("wait"), b.send("wait"), control);
    assert_eq!(first.unwrap().stop_reason, "cancelled");
    assert_eq!(second.unwrap().stop_reason, "end_turn");
    let reply = ThreadEvent::AgentMessage {
        text: "steered: only second".into(),
    };
    assert!(!events(&deps, &aid).contains(&reply));
    assert!(events(&deps, &bid).contains(&reply));
    a.close().await;
    b.close().await;
}

#[tokio::test]
async fn spec_73_a_message_goes_into_the_running_turn() {
    let world = World::new();
    let mut deps = world.harness().await;
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let id = session.id();
    let steerer = session.steerer();
    // With no turn running there is nothing to go into; the message waits for a turn.
    assert!(!steerer.steer("say early".into(), Vec::new()).await);
    while heard.try_recv().is_ok() {}
    let watch = async {
        heard.recv().await.unwrap();
        steerer
            .steer("look at the footer too".into(), Vec::new())
            .await
    };
    let (outcome, injected) = tokio::join!(session.send("wait"), watch);
    assert_eq!(outcome.unwrap().stop_reason, "end_turn");
    assert!(injected);
    let events = events(&deps, &id);
    let steered = events
        .iter()
        .position(|event| {
            event
                == &ThreadEvent::Steered {
                    text: "look at the footer too".into(),
                    attachments: Vec::new(),
                }
        })
        .expect("the steered message is in the ledger");
    let waiting = events
        .iter()
        .position(|event| {
            event
                == &ThreadEvent::AgentMessage {
                    text: "waiting".into(),
                }
        })
        .unwrap();
    let reply = events
        .iter()
        .position(|event| {
            event
                == &ThreadEvent::AgentMessage {
                    text: "steered: look at the footer too".into(),
                }
        })
        .unwrap();
    // The words before Lucas's message stay before it.
    assert!(waiting < steered && steered < reply);
    let view = session.view().unwrap();
    assert!(view.items.iter().any(|item| matches!(
        item,
        ThreadItem::User { text, steered: true, .. } if text == "look at the footer too"
    )));
    session.close().await;
}

#[tokio::test]
async fn spec_73_an_agent_without_steering_leaves_the_message_waiting() {
    let world = World::new();
    let mut deps = world.harness().await;
    deps.providers[0]
        .env
        .insert("FAKE_ACP_NO_STEER".into(), "1".into());
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    while heard.try_recv().is_ok() {}
    let steerer = session.steerer();
    let canceller = session.canceller();
    let watch = async {
        heard.recv().await.unwrap();
        let injected = steerer.steer("say more".into(), Vec::new()).await;
        canceller.cancel();
        injected
    };
    let (outcome, injected) = tokio::join!(session.send("wait"), watch);
    outcome.unwrap();
    assert!(!injected);
    assert!(
        !events(&deps, &session.id())
            .iter()
            .any(|event| matches!(event, ThreadEvent::Steered { .. }))
    );
    session.close().await;
}

#[tokio::test]
async fn spec_73_a_full_context_goes_on_in_a_fresh_session() {
    let world = World::new();
    let deps = world.harness().await;
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "context 100000 200000\nsay first",
    )
    .await
    .unwrap();
    let id = session.id();
    session.send("say second").await.unwrap();
    let compacted = |deps: &SessionDeps| {
        events(deps, &id)
            .into_iter()
            .filter(|event| matches!(event, ThreadEvent::Compacted { .. }))
            .collect::<Vec<_>>()
    };
    // Half full is not full.
    assert!(compacted(&deps).is_empty());
    session
        .send("context 180000 200000\nsay third")
        .await
        .unwrap();
    let before = deps.store().meta(&id).unwrap().session_id;
    session.send("say fourth").await.unwrap();
    assert_eq!(
        compacted(&deps),
        vec![ThreadEvent::Compacted {
            provider: "fake".into(),
            auto: true
        }]
    );
    let after = deps.store().meta(&id).unwrap().session_id;
    assert!(after.is_some() && after != before);
    let view = session.view().unwrap();
    assert_eq!(view.context, None);
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Compacted { auto: true, .. }))
    );
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "fourth"))
    );
    session.close().await;
}

#[tokio::test]
async fn spec_73_another_provider_and_model_take_over_and_read_the_thread() {
    let world = World::new();
    let mut deps = world.harness().await;
    let mut other = fake(&world.agent_state);
    other.id = "other".into();
    deps.providers.push(other);
    deps.probe = Some(matrix(vec![
        report("fake", Some("default"), CheckStatus::Pass),
        report("other", Some("default"), CheckStatus::Pass),
    ]));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say first",
    )
    .await
    .unwrap();
    let id = session.id();
    session.send("say second").await.unwrap();
    session.close().await;

    let decision = |revision, index, text: &str| {
        harness_core::memory::change(
            &deps.home,
            &world.project,
            &id,
            harness_contracts::MemoryChange {
                revision,
                index,
                text: Some(text.into()),
            },
        )
        .unwrap()
    };
    decision(0, None, "Retired value A1");
    decision(1, Some(0), "Current value B2");
    let mut session =
        ThreadSession::switch_main_agent(deps.clone(), &id, "other", Some("strong".into()))
            .unwrap();
    let meta = deps.store().meta(&id).unwrap();
    assert_eq!(meta.provider, "other");
    assert_eq!(meta.model.as_deref(), Some("strong"));
    session.send("which model").await.unwrap();
    session
        .send(r#"Call the tool read_thread of the MCP server named harness with arguments {"from": 1, "to": 2}"#)
        .await
        .unwrap();
    let said: Vec<String> = events(&deps, &id)
        .into_iter()
        .filter_map(|event| match event {
            ThreadEvent::AgentMessage { text } => Some(text),
            _ => None,
        })
        .collect();
    assert!(said.contains(&"model: strong".to_owned()));
    let sent = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect::<String>();
    assert!(sent.contains("Current value B2"));
    assert!(!sent.contains("Retired value A1"));
    let read = said.last().unwrap();
    assert!(read.contains("Messages #1 to #2 of"), "{read}");
    assert!(read.contains("#1 Lucas: say first"), "{read}");
    assert!(read.contains("#2 Main agent (fake): first"), "{read}");
    session.close().await;
}

#[tokio::test]
async fn unavailable_explicit_main_model_is_not_silently_substituted() {
    let world = World::new();
    let result = ThreadSession::start_with(
        world.harness().await,
        "fake",
        Some(world.project.clone()),
        "which model",
        ThreadChoice {
            model: Some("missing".into()),
            ..ThreadChoice::default()
        },
    )
    .await;
    assert!(
        matches!(result,Err(SessionError::NotPickable{reason,..}) if reason.contains("No prompt sent"))
    );
}
