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

pub(super) fn ready(provider: &str) -> ProviderReport {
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
