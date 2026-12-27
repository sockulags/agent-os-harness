use super::*;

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
        std::fs::create_dir_all(work.join("playbooks")).unwrap();
        std::fs::write(work.join("SKILL.md"), "# work\nThe beta's work skill.").unwrap();
        std::fs::write(
            work.join("playbooks").join("investigation.md"),
            "# investigation\nLook before you change.",
        )
        .unwrap();
        let project = support::project(root.path());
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
    pub(super) async fn harness(&self) -> SessionDeps {
        let settings = Settings {
            agent_os: AgentOsSettings {
                path: Some(self.beta.display().to_string()),
                ..AgentOsSettings::default()
            },
            ..Settings::default()
        };
        SessionDeps {
            legacy_workflow: true,
            home: self.root.path().join("home"),
            mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
            settings,
            providers: vec![fake("fake", &self.agent_state)],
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

pub(super) fn events(deps: &SessionDeps, id: &str) -> Vec<ThreadEvent> {
    deps.store()
        .entries(id)
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect()
}

pub(super) async fn live_session(
    world: &World,
    deps: &mut SessionDeps,
) -> (
    ThreadSession,
    tokio::sync::mpsc::UnboundedReceiver<LiveText>,
) {
    let (sent, heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    (session, heard)
}
