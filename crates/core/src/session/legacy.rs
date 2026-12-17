//! Adapter for clients that explicitly request the pre-0.9 workflow.
use super::*;

/// Spec 70: `/name rest` asks the main agent to run the playbook `playbooks/name.md`.
pub fn expand_command(message: &str, work_skill: &Path) -> String {
    let Some(rest) = message.strip_prefix('/') else {
        return message.to_owned();
    };
    let (name, after) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
    let path = format!("playbooks/{name}.md");
    let plain = name
        .chars()
        .all(|letter| letter.is_ascii_alphanumeric() || letter == '-' || letter == '_');
    if name.is_empty() || !plain || !work_skill.join(&path).is_file() {
        return message.to_owned();
    }
    let after = after.trim();
    let tail = if after.is_empty() {
        String::new()
    } else {
        format!("\n\n{after}")
    };
    format!("Run the agent-os playbook `{path}`: read it with read_playbook and follow it.{tail}")
}

/// Spec 70: the playbooks a `/` in the composer offers, by name, with their first heading.
pub fn playbook_commands(deps: &SessionDeps) -> Vec<PlaybookCommand> {
    if !deps.legacy_workflow {
        return Vec::new();
    }
    let Ok(work_skill) = deps.work_skill() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(work_skill.join("playbooks")) else {
        return Vec::new();
    };
    let mut commands: Vec<PlaybookCommand> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("md") {
                return None;
            }
            let name = path.file_stem()?.to_str()?.to_owned();
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            let description = text
                .lines()
                .map(str::trim)
                .find(|line| line.starts_with('#'))
                .map(|line| line.trim_start_matches('#').trim().to_owned())
                .unwrap_or_default();
            Some(PlaybookCommand { name, description })
        })
        .collect();
    commands.sort_by(|a, b| a.name.cmp(&b.name));
    commands
}

impl SessionDeps {
    /// The selected `skills/work/` as a thread starting now reads it (spec 54).
    pub(super) fn work_skill(&self) -> Result<PathBuf, SessionError> {
        if !self.legacy_workflow {
            return Ok(PathBuf::new());
        }
        let root = crate::agent_os::work_root(&self.settings.agent_os, &self.home)
            .map_err(SessionError::AgentOs)?
            .ok_or(SessionError::NoAgentOs)?;
        let work = root.join("skills").join("work");
        if work.join("SKILL.md").is_file() {
            crate::mcp::read_playbook(&work, "SKILL.md").map_err(SessionError::AgentOs)?;
            Ok(work)
        } else {
            Err(SessionError::AgentOs(format!(
                "Missing skills/work/SKILL.md in {}.",
                root.display()
            )))
        }
    }
}
