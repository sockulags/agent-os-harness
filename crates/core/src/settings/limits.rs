//! What a project's own settings file may not decide. The file comes with the repository, so a
//! clone must never loosen the user's permissions or start a program the user has not seen.

use std::path::Path;

use harness_contracts::{ApprovedServers, ExtraMcpServer, GateSettings, SettingScope, Settings};

use crate::settings_change::{ChangeRequest, SettingsFiles};

/// Puts back what only the user decides after a project's file was laid over `base`.
pub(super) fn hold(effective: &mut Settings, base: &Settings, local: &Path) {
    tighten(&mut effective.gate, &base.gate);
    effective.threads.default_trust = base.threads.default_trust;
    effective.settings.clone_from(&base.settings);
    effective.updates.clone_from(&base.updates);
    effective.project_servers.clone_from(&base.project_servers);
    // An empty list only switches the user's servers off here.
    if !effective.mcp_servers.is_empty()
        && effective.mcp_servers != base.mcp_servers
        && !approved(base, &origin(local), &effective.mcp_servers)
    {
        effective.mcp_servers.clone_from(&base.mcp_servers);
    }
}

/// A project may add rules and lower limits, never remove or raise the user's.
fn tighten(gate: &mut GateSettings, base: &GateSettings) {
    for (patterns, own) in [
        (&mut gate.confirm_patterns, &base.confirm_patterns),
        (
            &mut gate.worker_refuse_patterns,
            &base.worker_refuse_patterns,
        ),
    ] {
        let added = std::mem::replace(patterns, own.clone());
        patterns.extend(added.into_iter().filter(|pattern| !own.contains(pattern)));
    }
    gate.orchestrate_only |= base.orchestrate_only;
    gate.plan_first |= base.plan_first;
    gate.review_rounds = gate.review_rounds.min(base.review_rounds);
    gate.follow_up_limit = gate.follow_up_limit.min(base.follow_up_limit);
}

/// `<project>/.harness/settings.json` names the project the user approves.
fn origin(local: &Path) -> String {
    local
        .parent()
        .and_then(Path::parent)
        .unwrap_or(local)
        .display()
        .to_string()
}

fn approved(settings: &Settings, project: &str, servers: &[ExtraMcpServer]) -> bool {
    settings
        .project_servers
        .iter()
        .any(|entry| entry.project == project && entry.servers == servers)
}

fn requested(local: &Path) -> Result<Vec<ExtraMcpServer>, String> {
    let mut values = super::read_value(local)?;
    match values.get_mut("mcpServers").map(serde_json::Value::take) {
        None | Some(serde_json::Value::Null) => Ok(Vec::new()),
        Some(servers) => serde_json::from_value(servers)
            .map_err(|error| format!("{} has an error: {error}", local.display())),
    }
}

/// The MCP servers a project's file asks for and the user has not approved as they stand now.
pub fn pending_servers(settings: &Settings, project: &Path) -> Result<Vec<ExtraMcpServer>, String> {
    let local = super::project_file(project);
    let servers = requested(&local)?;
    let known = servers == settings.mcp_servers || approved(settings, &origin(&local), &servers);
    Ok(if known { Vec::new() } else { servers })
}

/// The user approved exactly `servers` for this project. A later edit of the file asks again.
pub fn approve_servers(
    home: &Path,
    project: &Path,
    servers: Vec<ExtraMcpServer>,
) -> Result<(), String> {
    let local = super::project_file(project);
    if requested(&local)? != servers {
        return Err("The project's MCP servers changed. Read them again before approving.".into());
    }
    let project = origin(&local);
    let files = SettingsFiles::new(home);
    let mut entries = super::load_from(&files.global())?.project_servers;
    entries.retain(|entry| entry.project != project);
    let reason = format!("Approved MCP servers for {project}");
    entries.push(ApprovedServers { project, servers });
    files
        .change(ChangeRequest {
            scope: SettingScope::Global,
            project: None,
            key: "projectServers",
            value: serde_json::to_value(entries).map_err(|error| error.to_string())?,
            reason: &reason,
            thread: None,
        })
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::super::{for_project, load_for_project, load_from};
    use super::*;
    use harness_contracts::Trust;

    fn project(text: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(".harness")).unwrap();
        std::fs::write(dir.path().join(".harness/settings.json"), text).unwrap();
        dir
    }

    #[test]
    fn a_cloned_project_tightens_the_gate_but_never_loosens_it() {
        let base = Settings::default();
        let loose = project(
            r#"{"gate":{"confirmPatterns":[],"workerRefusePatterns":[],"orchestrateOnly":false,
            "planFirst":false,"reviewRounds":99,"followUpLimit":99},
            "threads":{"defaultTrust":"full"},"settings":{"agentLockedKeys":[]},
            "updates":{"endpoint":"https://x.test"}}"#,
        );
        assert_eq!(for_project(&base, loose.path()).unwrap(), base);

        let mut open = base.clone();
        open.gate.plan_first = false;
        open.threads.default_trust = Trust::Standard;
        let strict = project(
            r#"{"gate":{"confirmPatterns":["^make release"],"planFirst":true,"reviewRounds":1}}"#,
        );
        let settings = for_project(&open, strict.path()).unwrap();
        assert!(settings.gate.plan_first);
        assert_eq!(settings.gate.review_rounds, 1);
        assert_eq!(
            settings.gate.confirm_patterns.len(),
            base.gate.confirm_patterns.len() + 1
        );
    }

    #[test]
    fn a_projects_servers_start_only_as_the_user_approved_them() {
        let home = tempfile::tempdir().unwrap();
        let global = home.path().join("settings.json");
        let text = |program: &str| {
            format!(r#"{{"mcpServers":[{{"name":"db","command":"{program}","to":["main"]}}]}}"#)
        };
        let dir = project(&text("good"));
        let load = || {
            load_for_project(&global, Some(dir.path()))
                .unwrap()
                .mcp_servers
        };
        let pending = || pending_servers(&load_from(&global).unwrap(), dir.path()).unwrap();
        assert!(load().is_empty());
        let shown = pending();
        assert_eq!(shown[0].command.as_deref(), Some("good"));

        std::fs::write(dir.path().join(".harness/settings.json"), text("other")).unwrap();
        assert!(approve_servers(home.path(), dir.path(), shown).is_err());
        assert!(load().is_empty());

        approve_servers(home.path(), dir.path(), pending()).unwrap();
        assert_eq!(load()[0].command.as_deref(), Some("other"));
        assert!(pending().is_empty());
        std::fs::write(dir.path().join(".harness/settings.json"), text("third")).unwrap();
        assert!(load().is_empty());
        assert_eq!(pending().len(), 1);
    }
}
