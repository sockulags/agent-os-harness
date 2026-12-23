use super::*;

pub(super) fn fake(state: &Path) -> ProviderDefinition {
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

pub(super) fn report(provider: &str, gate_mode: Option<&str>, mcp: CheckStatus) -> ProviderReport {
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
        read_only_mode: None,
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

pub(super) fn matrix(reports: Vec<ProviderReport>) -> CapabilityMatrix {
    CapabilityMatrix {
        date: "2026-12-08".into(),
        os: std::env::consts::OS.into(),
        harness_version: "test".into(),
        providers: reports,
    }
}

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
        let project = root.path().join("my-store");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("README.md"), "my-store\n").unwrap();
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

pub(super) fn events(deps: &SessionDeps, id: &str) -> Vec<ThreadEvent> {
    deps.store()
        .entries(id)
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect()
}
