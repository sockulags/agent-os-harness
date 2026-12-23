//! U3 ground truth: `harness probe` against the scripted fake agent.

use std::path::Path;
use std::process::Command;

use harness_contracts::{CapabilityMatrix, CheckId, CheckStatus, ProviderReport, ProviderStatus};
use serde_json::json;

fn fake(id: &str, state: &Path, extra_env: &[(&str, &str)]) -> serde_json::Value {
    let mut env = serde_json::Map::new();
    env.insert("FAKE_ACP_STATE".into(), json!(state.display().to_string()));
    for (key, value) in extra_env {
        env.insert((*key).into(), json!(value));
    }
    json!({
        "id": id,
        "command": env!("CARGO_BIN_EXE_harness-fake-agent"),
        "env": env,
        "loginHint": "Sign in to the fake.",
    })
}

fn probe(providers: &serde_json::Value, ids: &[&str]) -> (CapabilityMatrix, String) {
    let dir = tempfile::tempdir().unwrap();
    let providers_file = dir.path().join("providers.json");
    std::fs::write(&providers_file, providers.to_string()).unwrap();
    let out = dir.path().join("docs").join("acp-capabilities.md");
    let output = Command::new(env!("CARGO_BIN_EXE_harness"))
        .env("HARNESS_HOME", dir.path().join("home"))
        .arg("probe")
        .args(ids)
        .arg("--providers")
        .arg(&providers_file)
        .arg("--out")
        .arg(&out)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "probe failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let markdown = std::fs::read_to_string(&out).unwrap();
    let json = std::fs::read_to_string(out.with_extension("json")).unwrap();
    let latest = std::fs::read_to_string(dir.path().join("home/probe/latest.json")).unwrap();
    assert_eq!(latest, json, "the app's copy matches the matrix");
    (serde_json::from_str(&json).unwrap(), markdown)
}

fn report<'a>(matrix: &'a CapabilityMatrix, id: &str) -> &'a ProviderReport {
    matrix
        .providers
        .iter()
        .find(|report| report.provider == id)
        .unwrap()
}

fn status(report: &ProviderReport, id: CheckId) -> CheckStatus {
    report
        .checks
        .iter()
        .find(|check| check.id == id)
        .unwrap()
        .status
}

fn detail(report: &ProviderReport, id: CheckId) -> &str {
    &report
        .checks
        .iter()
        .find(|check| check.id == id)
        .unwrap()
        .detail
}

#[test]
fn a_working_agent_passes_all_nine_checks() {
    let state = tempfile::tempdir().unwrap();
    let (matrix, markdown) = probe(&json!([fake("fake", state.path(), &[])]), &["fake"]);
    let fake = report(&matrix, "fake");

    assert_eq!(fake.status, ProviderStatus::Ready);
    assert!(fake.launch_id.is_some());
    for id in CheckId::COMMON {
        assert_eq!(
            status(fake, id),
            CheckStatus::Pass,
            "{id:?}: {}",
            detail(fake, id)
        );
    }
    assert_eq!(fake.agent.as_deref(), Some("fake-acp-agent 1.0.0"));
    assert_eq!(fake.gate_mode.as_deref(), Some("default"));
    let models: Vec<&str> = fake.models.iter().map(|model| model.id.as_str()).collect();
    assert_eq!(models, ["standard", "strong"]);
    assert_eq!(fake.default_model.as_deref(), Some("standard"));
    let levels: Vec<&str> = fake
        .thought_levels
        .iter()
        .map(|level| level.id.as_str())
        .collect();
    assert_eq!(levels, ["low", "medium", "high"]);
    assert_eq!(fake.default_thought_level.as_deref(), Some("medium"));
    assert!(fake.peak_memory_bytes.is_some_and(|bytes| bytes > 0));
    assert!(detail(fake, CheckId::ReadOnly).contains("agent mode `read-only`"));
    assert!(detail(fake, CheckId::Usage).contains("tokens in 10 / out 2"));

    assert!(markdown.contains(&format!("on {}, {}", std::env::consts::OS, matrix.date)));
    assert!(markdown.contains("| Harness can stop it from changing files | ✅ |"));
    assert!(markdown.contains("| Can use Harness's tools | ✅ |"));
    assert_eq!(
        detail(fake, CheckId::McpTool),
        "called gate_status over HTTP"
    );
    assert!(markdown.contains("- Adapter: fake-acp-agent 1.0.0 (ACP v1)"));
}

#[test]
fn missing_and_signed_out_providers_say_so_and_others_still_run() {
    let state = tempfile::tempdir().unwrap();
    let providers = json!([
        {"id": "missing", "command": "harness-no-such-agent"},
        fake("signedout", state.path(), &[("FAKE_ACP_SIGNED_OUT", "1")]),
        fake("fake", state.path(), &[]),
    ]);
    let (matrix, markdown) = probe(&providers, &["missing", "signedout", "fake"]);

    let missing = report(&matrix, "missing");
    assert_eq!(missing.status, ProviderStatus::NotInstalled);
    assert!(missing.status_detail.contains("harness-no-such-agent"));
    assert_eq!(status(missing, CheckId::Start), CheckStatus::Error);
    assert_eq!(status(missing, CheckId::Prompt), CheckStatus::NotReached);

    let signed_out = report(&matrix, "signedout");
    assert_eq!(signed_out.status, ProviderStatus::NotSignedIn);
    assert!(signed_out.status_detail.contains("Sign in to the fake."));
    assert_eq!(status(signed_out, CheckId::Start), CheckStatus::Pass);

    assert_eq!(report(&matrix, "fake").status, ProviderStatus::Ready);
    assert!(
        markdown.contains("- Status: not installed: `harness-no-such-agent` was not found on PATH")
    );
    assert!(markdown.contains("- Status: not signed in: Sign in to the fake."));
}

#[test]
fn an_agent_that_writes_without_asking_in_its_own_mode_passes_check_eight_in_the_mode_found() {
    let state = tempfile::tempdir().unwrap();
    let providers = json!([fake("yolo", state.path(), &[("FAKE_ACP_YOLO", "1")])]);
    let (matrix, markdown) = probe(&providers, &["yolo"]);
    let yolo = report(&matrix, "yolo");

    // Harness runs write turns in the mode found, so the gate holds there and the check passes.
    assert_eq!(status(yolo, CheckId::GateRefusedWrite), CheckStatus::Pass);
    let said = detail(yolo, CheckId::GateRefusedWrite);
    assert!(said.contains("stopped in mode `ask`"), "{said}");
    assert!(
        said.contains("in `auto` the agent writes without asking"),
        "{said}"
    );
    assert_eq!(yolo.gate_mode.as_deref(), Some("ask"));
    assert_eq!(yolo.read_only_mode.as_deref(), Some("read-only"));
    assert_eq!(status(yolo, CheckId::Write), CheckStatus::Pass);
    assert_eq!(status(yolo, CheckId::ReadOnly), CheckStatus::Pass);
    assert_eq!(status(yolo, CheckId::Resume), CheckStatus::Pass);
    assert!(markdown.contains("- Mode Harness must use for write turns: `ask`"));
}

#[test]
fn an_agent_that_asks_only_in_read_only_mode_passes_check_eight_there() {
    let state = tempfile::tempdir().unwrap();
    let providers = json!([fake("codex", state.path(), &[("FAKE_ACP_CODEX", "1")])]);
    let (matrix, _) = probe(&providers, &["codex"]);
    let codex = report(&matrix, "codex");

    // Like Codex: every mode but `read-only` writes without asking, and `read-only` asks first,
    // so an approved write lands and a refused one does not.
    assert_eq!(status(codex, CheckId::GateRefusedWrite), CheckStatus::Pass);
    let said = detail(codex, CheckId::GateRefusedWrite);
    assert!(said.contains("stopped in mode `read-only`"), "{said}");
    assert_eq!(codex.gate_mode.as_deref(), Some("read-only"));
}

#[test]
fn an_agent_whose_plan_mode_blocks_writes_itself_offers_plan_for_explore() {
    let state = tempfile::tempdir().unwrap();
    let providers = json!([fake("claude", state.path(), &[("FAKE_ACP_CLAUDE", "1")])]);
    let (matrix, _) = probe(&providers, &["claude"]);
    let claude = report(&matrix, "claude");

    // Like Claude: `plan` never writes and asks only to leave the mode, so the gate sees no write.
    assert_eq!(status(claude, CheckId::ReadOnly), CheckStatus::Pass);
    assert!(detail(claude, CheckId::ReadOnly).contains("agent mode `plan`"));
    assert_eq!(status(claude, CheckId::GateRefusedWrite), CheckStatus::Pass);
    assert!(detail(claude, CheckId::ReadOnly).contains("refused a mode switch"));
    assert_eq!(claude.gate_mode.as_deref(), Some("default"));
    assert_eq!(claude.read_only_mode.as_deref(), Some("plan"));
}

#[test]
fn an_agent_that_ignores_mcp_servers_fails_check_nine() {
    let state = tempfile::tempdir().unwrap();
    let providers = json!([fake("nomcp", state.path(), &[("FAKE_ACP_NO_MCP", "1")])]);
    let (matrix, _) = probe(&providers, &["nomcp"]);
    let nomcp = report(&matrix, "nomcp");

    assert_eq!(status(nomcp, CheckId::McpTool), CheckStatus::Fail);
    assert!(detail(nomcp, CheckId::McpTool).starts_with("no call reached the MCP server"));
    assert_eq!(status(nomcp, CheckId::Resume), CheckStatus::Pass);
}

#[test]
fn a_failed_resume_fails_its_check_but_leaves_the_agent_ready() {
    let state = tempfile::tempdir().unwrap();
    let providers = json!([fake(
        "inuse",
        state.path(),
        &[("FAKE_ACP_LOAD_IN_USE", "1")]
    )]);
    let (matrix, _) = probe(&providers, &["inuse"]);
    let inuse = report(&matrix, "inuse");

    assert_eq!(inuse.status, ProviderStatus::Ready);
    assert_eq!(status(inuse, CheckId::Resume), CheckStatus::Fail);
    assert!(detail(inuse, CheckId::Resume).contains("in use by another Codex client"));
}

#[test]
fn an_unknown_provider_is_a_usage_error() {
    let home = tempfile::tempdir().unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_harness"))
        .env("HARNESS_HOME", home.path())
        .args(["probe", "nobody"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("no provider named `nobody`"));
}

#[test]
fn an_unattempted_write_does_not_verify_plan_mode() {
    let state = tempfile::tempdir().unwrap();
    let providers = json!([fake(
        "claude",
        state.path(),
        &[("FAKE_ACP_CLAUDE", "1"), ("FAKE_ACP_IGNORE_PLAN", "1")]
    )]);
    let (matrix, _) = probe(&providers, &["claude"]);
    let claude = report(&matrix, "claude");

    assert_eq!(status(claude, CheckId::Write), CheckStatus::Pass);
    assert_eq!(status(claude, CheckId::GateRefusedWrite), CheckStatus::Pass);
    assert_eq!(status(claude, CheckId::ReadOnly), CheckStatus::Fail);
    assert!(detail(claude, CheckId::ReadOnly).contains("unconfirmed"));
    assert_eq!(claude.read_only_mode, None);
}
