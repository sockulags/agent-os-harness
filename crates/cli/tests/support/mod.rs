use super::*;

pub(super) fn fake(id: &str, state: &Path) -> ProviderDefinition {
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

pub(super) fn project(root: &Path) -> PathBuf {
    let project = root.join("my-store");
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
            std::process::Command::new("git")
                .arg("-C")
                .arg(&project)
                .args(args)
                .status()
                .unwrap()
                .success()
        );
    }
    project
}
