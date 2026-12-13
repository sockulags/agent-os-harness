//! Project guidance and session-scoped routing, loaded when Lucas opens the project menu.

use std::{collections::BTreeMap, fs::File, io::Read, path::Path, sync::Arc};

use harness_contracts::{ProjectContext, ProjectRoute, Role};
use harness_core::{session, settings};
use tauri::State;

use crate::threads::Threads;

fn guidance(project: &Path, limit: u64) -> BTreeMap<String, String> {
    let mut entries = BTreeMap::new();
    let Ok(root) = project.canonicalize() else {
        return entries;
    };
    for name in [
        ".agent-os/verify/verify.md",
        "AGENTS.md",
        "CLAUDE.md",
        "DECISIONS.md",
        "docs/decisions.md",
    ] {
        let Ok(path) = root.join(name).canonicalize() else {
            continue;
        };
        if !path.starts_with(&root) || !path.is_file() {
            continue;
        }
        let Ok(file) = File::open(path) else {
            continue;
        };
        let mut bytes = Vec::new();
        if file
            .take(limit.saturating_add(1))
            .read_to_end(&mut bytes)
            .is_err()
        {
            continue;
        }
        let truncated = bytes.len() as u64 > limit;
        if truncated {
            bytes.pop();
        }
        let mut text = String::from_utf8_lossy(&bytes).into_owned();
        if truncated {
            text.push_str("\n… Open the file to read the rest.");
        }
        if name == "CLAUDE.md" && entries.get("AGENTS.md") == Some(&text) && !truncated {
            continue;
        }
        entries.insert(name.to_owned(), text);
    }
    entries
}

#[tauri::command]
pub async fn project_context(
    threads: State<'_, Arc<Threads>>,
    id: String,
) -> Result<ProjectContext, String> {
    let workers = threads.project_workers(&id);
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = deps.store().meta(&id).map_err(|error| error.to_string())?;
        let project = meta.project.as_deref().map(Path::new);
        let settings = match &workers {
            Some(active) => active.settings(),
            None => settings::load_for_project(&deps.home.join("settings.json"), project)?,
        };
        let choices = session::with_pickers(
            session::main_agent_choices(deps.probe.as_ref(), &deps.providers),
            &settings.pickers,
        );
        let history = meta
            .project
            .as_deref()
            .filter(|_| settings.workers.recommendation_samples > 0)
            .and_then(|path| {
                harness_core::recommendations::History::load(&deps.store(), path).ok()
            });
        let available_providers = choices
            .iter()
            .filter(|choice| {
                choice.available && settings::check_provider(&settings, &choice.provider).is_ok()
            })
            .map(|choice| choice.provider.clone())
            .collect();
        let overrides = workers
            .as_ref()
            .map(harness_core::workers::Workers::overrides)
            .unwrap_or_default();
        let routes = Role::ALL
            .into_iter()
            .map(|role| {
                let (assignment, reason) = if let Some(active) = &workers {
                    match active.route(role) {
                        Ok((assignment, reason)) => (Some(assignment), reason),
                        Err(reason) => (None, reason),
                    }
                } else {
                    let configured = settings::role_assignment(&settings, role, &meta.provider);
                    match settings::check_provider(&settings, &configured.provider) {
                        Ok(()) => (
                            Some(configured),
                            "Configured default. Rechecked when the session opens.".into(),
                        ),
                        Err(reason) => (None, reason),
                    }
                };
                let recommendation = assignment.as_ref().and_then(|route| {
                    if route.model.is_some() || overrides.contains_key(role.name()) {
                        return None;
                    }
                    let choice = choices
                        .iter()
                        .find(|c| c.available && c.provider == route.provider)?;
                    settings::check_provider(&settings, &choice.provider).ok()?;
                    let models = choice
                        .models
                        .iter()
                        .map(|model| model.id.as_str())
                        .collect::<Vec<_>>();
                    history.as_ref()?.recommend(
                        role,
                        &choice.provider,
                        &models,
                        settings.workers.recommendation_samples,
                    )
                });
                ProjectRoute {
                    recommendation,
                    role,
                    assignment,
                    reason,
                    override_provider: overrides.get(role.name()).cloned(),
                }
            })
            .collect();
        Ok(ProjectContext {
            allowed_providers: settings.roles.allowed_providers,
            available_providers,
            routes,
            can_override: workers.is_some(),
            checks: settings.checks.commands,
            guidance: project
                .map(|folder| guidance(folder, settings.threads.handover_chars))
                .unwrap_or_default(),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn override_route(
    threads: State<'_, Arc<Threads>>,
    id: String,
    role: Role,
    provider: Option<String>,
) -> Result<(), String> {
    threads
        .project_workers(&id)
        .ok_or("This session is no longer open. Reopen it before assigning workers.")?
        .override_provider(role.name(), provider)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn project_guidance_is_bounded_and_skips_duplicate_policy() {
        let root = tempfile::tempdir().unwrap();
        for name in ["AGENTS.md", "CLAUDE.md"] {
            fs::write(root.path().join(name), "Read this").unwrap();
        }
        fs::write(root.path().join("secrets.txt"), "not guidance").unwrap();
        fs::create_dir_all(root.path().join(".agent-os/verify")).unwrap();
        fs::write(
            root.path().join(".agent-os/verify/verify.md"),
            "pnpm run check",
        )
        .unwrap();
        let files = guidance(root.path(), 10);
        assert_eq!(files.len(), 2);
        assert_eq!(files["AGENTS.md"], "Read this");
        assert!(files[".agent-os/verify/verify.md"].starts_with("pnpm run c\n…"));
    }

    #[cfg(unix)]
    #[test]
    fn project_guidance_does_not_follow_links_outside_the_project() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("project");
        fs::create_dir(&project).unwrap();
        let outside = root.path().join("private");
        fs::write(&outside, "unrelated").unwrap();
        std::os::unix::fs::symlink(outside, project.join("AGENTS.md")).unwrap();
        assert!(guidance(&project, 100).is_empty());
    }
}
