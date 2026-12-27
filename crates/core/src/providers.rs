//! Built-in provider definitions. A providers file can override or add to them.

use harness_contracts::ProviderDefinition;

// Exact versions, so the adapter a thread runs is the one the probe checked (spec 5, rev 6).
// A newer one comes with a Harness release, or through `providers.json`, and the probe runs again.
const CLAUDE_AGENT_ACP: &str = "0.119.1";
const CODEX_ACP: &str = "2.14.1";

fn npx() -> String {
    // Rust only resolves `.exe` files on Windows, and npx ships as a `.cmd` there.
    if cfg!(windows) { "npx.cmd" } else { "npx" }.to_owned()
}

pub fn builtin() -> Vec<ProviderDefinition> {
    vec![
        ProviderDefinition {
            id: "claude".into(),
            command: npx(),
            args: vec![
                "-y".into(),
                format!("@agentclientprotocol/claude-agent-acp@{CLAUDE_AGENT_ACP}"),
            ],
            env: Default::default(),
            login_hint: Some("Sign in once with Claude Code: run `claude`, then `/login`.".into()),
        },
        ProviderDefinition {
            id: "codex".into(),
            command: npx(),
            args: vec![
                "-y".into(),
                format!("@agentclientprotocol/codex-acp@{CODEX_ACP}"),
            ],
            env: Default::default(),
            login_hint: Some("Sign in once with the Codex CLI: `codex login`.".into()),
        },
        ProviderDefinition {
            id: "gemini".into(),
            command: "agy".into(),
            args: vec!["acp".into()],
            env: Default::default(),
            login_hint: Some(crate::antigravity::LOGIN_HINT.into()),
        },
    ]
}

/// Built-ins with `overrides` applied by id; unknown ids are added in order.
pub fn merge(overrides: Vec<ProviderDefinition>) -> Vec<ProviderDefinition> {
    let mut providers = builtin();
    for provider in overrides {
        match providers.iter_mut().find(|known| known.id == provider.id) {
            Some(known) => *known = provider,
            None => providers.push(provider),
        }
    }
    providers
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_in_adapters_name_an_exact_version() {
        let exact =
            regex::Regex::new(r"^@agentclientprotocol/[a-z-]+@[0-9]+\.[0-9]+\.[0-9]+$").unwrap();
        let providers = builtin();
        for id in ["claude", "codex"] {
            let provider = providers.iter().find(|p| p.id == id).unwrap();
            assert_eq!(provider.command, npx());
            assert!(
                matches!(provider.args.as_slice(), [flag, package] if flag == "-y" && exact.is_match(package)),
                "{id}"
            );
        }
    }

    #[test]
    fn overrides_replace_by_id_and_add_new_ones() {
        let custom = ProviderDefinition {
            id: "codex".into(),
            command: "codex-acp".into(),
            args: Vec::new(),
            env: Default::default(),
            login_hint: None,
        };
        let extra = ProviderDefinition {
            id: "local".into(),
            ..custom.clone()
        };
        let merged = merge(vec![custom, extra]);
        let ids: Vec<&str> = merged.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["claude", "codex", "gemini", "local"]);
        assert_eq!(merged[1].command, "codex-acp");
    }
}
