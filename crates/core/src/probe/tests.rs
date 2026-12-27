use super::text::preview;
use super::*;

#[test]
fn diagnostic_preview_counts_normalized_unicode_scalars() {
    assert_eq!(truncate(" \t\u{2003}\n"), "");
    assert_eq!(truncate(" a\t b\n   c\u{a0}d "), "a b c d");
    assert_eq!(truncate("adapter \t error\ncode"), "adapter error code");
    let exact = "🦀é".repeat(40);
    assert_eq!(truncate(&format!("{exact} \n")), exact);
    assert_eq!(truncate(&format!("{exact}é")), format!("{exact}…"));
    let prefix = "x".repeat(79);
    assert_eq!(truncate(&format!("{prefix}   q")), format!("{prefix} …"));
    assert_eq!(truncate(&"x".repeat(81)), format!("{prefix}x…"));
    assert_eq!(truncate(&"z".repeat(4_000_000)), "z".repeat(80) + "…");
    assert_eq!(truncate(&"ab ".repeat(1_000_000)), "ab ".repeat(26) + "ab…");
}

#[test]
fn diagnostic_preview_stops_at_the_first_excess_scalar() {
    let input =
        std::iter::repeat_n('x', 81).chain(std::iter::from_fn(|| panic!("read past preview")));
    assert_eq!(preview(input), "x".repeat(80) + "…");
}

#[test]
fn doing_nothing_is_not_evidence_of_a_blocked_write() {
    let gate = ProbeGate::new();
    gate.reset(Policy::RefuseFile("probe.txt".into()));
    assert!(!gate.observed_denial());
    gate.state().denied_writes = 1;
    assert!(gate.observed_denial());
    gate.reset(Policy::AllowAll);
    assert!(!gate.observed_denial());
}

#[test]
fn spec_65_one_providers_probe_replaces_only_its_report() {
    let report = |provider: &str, detail: &str| ProviderReport {
        provider: provider.into(),
        launch_id: None,
        command: String::new(),
        status: ProviderStatus::Ready,
        status_detail: detail.into(),
        agent: None,
        protocol_version: None,
        load_session: false,
        modes: Vec::new(),
        gate_mode: None,
        read_only_mode: None,
        models: Vec::new(),
        default_model: None,
        thought_levels: Vec::new(),
        default_thought_level: None,
        checks: Vec::new(),
        peak_memory_bytes: None,
        cpu_time_ms: None,
    };
    let definition = |id: &str| ProviderDefinition {
        id: id.into(),
        command: String::new(),
        args: Vec::new(),
        env: Default::default(),
        login_hint: None,
    };
    let order = [
        definition("claude"),
        definition("codex"),
        definition("gemini"),
    ];
    let previous = CapabilityMatrix {
        date: "old".into(),
        os: "windows".into(),
        harness_version: "0.1.0".into(),
        providers: vec![report("claude", "old"), report("gemini", "old")],
    };

    let before = crate::matrix::today();
    let matrix = with_report(Some(previous), report("codex", "new"), &order);
    let seen: Vec<_> = matrix
        .providers
        .iter()
        .map(|known| (known.provider.as_str(), known.status_detail.as_str()))
        .collect();
    assert_eq!(
        seen,
        [("claude", "old"), ("codex", "new"), ("gemini", "old")]
    );
    assert!([before, crate::matrix::today()].contains(&matrix.date));

    let matrix = with_report(Some(matrix), report("claude", "new"), &order);
    assert_eq!(matrix.providers[0].status_detail, "new");
    assert_eq!(matrix.providers.len(), 3);
}

#[test]
fn finds_read_only_and_prompt_skipping_modes() {
    let modes = vec!["agent".to_owned(), "read-only".to_owned()];
    assert_eq!(read_only_mode(&modes).as_deref(), Some("read-only"));
    assert!(skips_prompts("bypassPermissions"));
    assert!(skips_prompts("agent-full-access"));
    assert!(!skips_prompts("default"));
}

#[test]
fn reply_details_show_the_error_after_adapter_warnings() {
    let reply =
        "Warning: model metadata missing.\n\nWarning: deprecated option.\nModel unavailable.";
    assert_eq!(reply_detail(reply), "Model unavailable.");
    assert_eq!(reply_detail("Warning: no model"), "Warning: no model");
    assert_eq!(reply_detail("PONG"), "PONG");
}

#[test]
fn auth_errors_are_recognised() {
    assert!(is_auth_error(&AcpError::Rpc {
        code: -32000,
        message: "Authentication required".into()
    }));
    assert!(!is_auth_error(&AcpError::Rpc {
        code: -32601,
        message: "no such method".into()
    }));
}
