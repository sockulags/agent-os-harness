//! Google Antigravity CLI, https://antigravity.google/docs/ide/extensions/acp/
use std::process::Stdio;
use std::time::Duration;

use harness_acp::{is_antigravity, schema as acp};
use harness_contracts::ProviderDefinition;
use tokio::process::Command;

pub const LOGIN_HINT: &str = "Sign in with Antigravity CLI using agy login (1.5.28+) or start agy interactively, then choose Test Gemini.";
pub const INSTALL_HINT: &str = "Install Antigravity CLI 1.5.26 or newer, check agy --version and agy acp --help and restart Harness. On Windows check %LOCALAPPDATA%\\agy\\bin on PATH.";
const UPDATE: &str = "Gemini needs HTTP MCP to use Harness tools. Update Antigravity CLI to 1.5.26 or newer, then choose Test Gemini.";

fn version(text: &str) -> Option<(u32, u32, u32)> {
    let mut parts = text.trim().trim_start_matches('v').split(['.', '-', '+']);
    Some((
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    ))
}

pub(crate) fn compatible(
    def: &ProviderDefinition,
    init: &acp::InitializeResponse,
) -> Result<(), String> {
    if !is_antigravity(def) {
        return Ok(());
    }
    if def
        .args
        .iter()
        .any(|arg| arg.split('=').next() == Some("--dangerously-skip-permissions"))
    {
        return Err(
            "Remove --dangerously-skip-permissions from the Gemini provider and test the connection again."
                .into(),
        );
    }
    let old = init
        .agent_info
        .as_ref()
        .and_then(|info| version(&info.version))
        .is_some_and(|v| v < (1, 5, 26));
    if !init.agent_capabilities.mcp_capabilities.http
        || (old && !def.args.iter().any(|arg| arg == "--process-per-session"))
    {
        return Err(UPDATE.into());
    }
    Ok(())
}

pub(crate) fn work_verified(
    def: &ProviderDefinition,
    report: &harness_contracts::ProviderReport,
) -> bool {
    use harness_contracts::{CheckId, CheckStatus};
    report.launch_id.as_ref() == Some(&crate::versions::launch_id(def))
        && report.gate_mode.as_deref() == Some("default")
        && report.modes.iter().any(|mode| mode == "default")
        && [
            CheckId::Start,
            CheckId::Prompt,
            CheckId::Write,
            CheckId::GateRefusedWrite,
        ]
        .into_iter()
        .all(|id| {
            report
                .checks
                .iter()
                .any(|c| c.id == id && c.status == CheckStatus::Pass)
        })
}

pub(crate) fn steering_verified(
    def: &ProviderDefinition,
    matrix: Option<&harness_contracts::CapabilityMatrix>,
) -> bool {
    use harness_contracts::{CheckId, CheckStatus};
    !is_antigravity(def)
        || matrix.is_some_and(|matrix| {
            matrix.providers.iter().any(|report| {
                report.provider == def.id
                    && report.launch_id.as_ref() == Some(&crate::versions::launch_id(def))
                    && report.checks.iter().any(|check| {
                        check.id == CheckId::Steering && check.status == CheckStatus::Pass
                    })
            })
        })
}

pub(crate) fn mode(
    def: &ProviderDefinition,
    offered: Option<&acp::SessionModeState>,
    wanted: Option<&str>,
    explore: bool,
) -> Result<(), String> {
    if !is_antigravity(def) {
        return Ok(());
    }
    let allowed = if explore {
        matches!(wanted, Some("plan" | "read-only"))
    } else {
        wanted == Some("default")
    };
    if allowed
        && offered.is_some_and(|modes| {
            modes
                .available_modes
                .iter()
                .any(|m| Some(m.id.0.as_ref()) == wanted)
        })
    {
        return Ok(());
    }
    Err("Gemini lacks a verified permission mode. Choose Test Gemini before continuing. No prompt sent.".into())
}

// The CLI owns credentials and the browser. Never collect its output, tokens or login URLs.
async fn cli(def: &ProviderDefinition, args: &[&str], seconds: u64) -> Result<bool, String> {
    let mut command = Command::new(&def.command);
    harness_acp::no_window_async(&mut command);
    let status = command
        .envs(&def.env)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .status();
    tokio::time::timeout(Duration::from_secs(seconds), status)
        .await
        .map_err(|_| {
            "Antigravity CLI timed out. Use agy login in a terminal and check again.".to_string()
        })?
        .map(|code| code.success())
        .map_err(|_| INSTALL_HINT.to_string())
}

/// A local account check is advisory. ACP can also use an API key or enterprise credentials.
pub async fn account(def: &ProviderDefinition, sign_in: bool) -> Result<String, String> {
    if !is_antigravity(def) {
        return Err("This provider does not use agy acp.".into());
    }
    // Older CLIs lack the login subcommand. Never let a status check fall through
    // to an interactive CLI, even before the first probe.
    let mut command = Command::new(&def.command);
    harness_acp::no_window_async(&mut command);
    let output = command
        .envs(&def.env)
        .arg("--version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    let result = tokio::time::timeout(Duration::from_secs(10), output)
        .await
        .map_err(|_| "agy --version timed out. Check Antigravity CLI in a terminal.".to_string())?
        .map_err(|_| INSTALL_HINT.to_string())?;
    let installed = version(&String::from_utf8_lossy(&result.stdout));
    if !result.status.success() || installed.is_none() {
        return Err(INSTALL_HINT.into());
    }
    if installed < Some((1, 5, 26)) {
        return Err(UPDATE.into());
    }
    if installed < Some((1, 5, 28)) {
        return Err(
            "Start agy in a terminal to sign in or update to 1.5.28 or newer for sign-in controls."
                .into(),
        );
    }
    if sign_in && !cli(def, &["login"], 180).await? {
        return Err(LOGIN_HINT.into());
    }
    if cli(def, &["login", "--status"], 10).await? {
        Ok(
            "Antigravity CLI is signed in. Choose Test Gemini to check access and permissions."
                .into(),
        )
    } else {
        Ok(format!("CLI sign-in could not be confirmed. {LOGIN_HINT}"))
    }
}

pub(crate) async fn login_help(def: &ProviderDefinition, agent: Option<&str>) -> String {
    if agent
        .and_then(|name| version(name.split_whitespace().next_back()?))
        .is_some_and(|v| v >= (1, 5, 28))
    {
        match cli(def, &["login","--status"], 10).await {
            Ok(true) => return "The CLI is signed in but ACP requires authentication. Check the selected Google account or enterprise credentials in agy, then probe again.".into(),
            Ok(false) => return format!("agy login --status could not confirm a session. {LOGIN_HINT}"),
            Err(detail) => return detail,
        }
    }
    LOGIN_HINT.into()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_comparison_uses_components() {
        assert!(version("1.5.9").unwrap() < version("1.5.26").unwrap());
        assert_eq!(version("v1.5.32+build"), Some((1, 5, 32)));
        assert_eq!(version("unknown"), None);
    }
}
