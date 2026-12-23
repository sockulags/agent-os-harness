use super::*;

pub(super) const WORKER_RULES: &str = "# Worker rules\nNever push.";

pub(super) struct World {
    pub(super) root: tempfile::TempDir,
    pub(super) beta: PathBuf,
    pub(super) project: PathBuf,
    pub(super) agent_state: PathBuf,
}

impl World {
    pub(super) fn new() -> Self {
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
        let project = root.path().join("my-store");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("README.md"), "my-store\n").unwrap();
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

    pub(super) async fn harness(&self, tune: impl FnOnce(&mut Settings)) -> SessionDeps {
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
            legacy_workflow: true,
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

    pub(super) fn entries(&self, session: &ThreadSession) -> Vec<LedgerEntry> {
        ThreadStore::new(self.root.path().join("home").join("threads"))
            .open(&session.id())
            .unwrap()
            .replay()
            .unwrap()
    }
}

pub(super) fn call(tool: &str, arguments: Value) -> String {
    format!("Call the tool {tool} of the MCP server named harness with arguments {arguments}")
}

pub(super) fn agent_text(entries: &[LedgerEntry], worker: Option<&str>) -> Vec<String> {
    entries
        .iter()
        .filter(|entry| entry.worker.as_deref() == worker)
        .filter_map(|entry| match &entry.event {
            ThreadEvent::AgentMessage { text } => Some(text.clone()),
            _ => None,
        })
        .collect()
}

pub(super) fn builder_plan(summary: &str) -> String {
    call("propose_plan", json!({"summary":summary,"steps":["Build"]}))
}

pub(super) fn hold_other_init(
    world: &World,
    deps: &mut SessionDeps,
    address: std::net::SocketAddr,
) {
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

pub(super) fn approve_latest_plan(world: &World, session: &ThreadSession) {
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
