//! Project guidance and session-scoped routing, loaded when the user opens the project menu.

use std::{collections::BTreeMap, fs::File, io::Read, path::Path, sync::Arc};

use harness_contracts::{ProjectContext, ProjectRoute, Role};
use harness_core::{session, settings};
use tauri::State;

use crate::threads::Threads;

fn guidance_text(bytes: &[u8], truncated: bool) -> String {
    let mut text = String::with_capacity(bytes.len());
    let mut chunks = bytes.utf8_chunks().peekable();
    while let Some(chunk) = chunks.next() {
        text.push_str(chunk.valid());
        let invalid = chunk.invalid();
        if invalid.is_empty() {
            continue;
        }
        if truncated
            && chunks.peek().is_none()
            && matches!(std::str::from_utf8(invalid), Err(err) if err.error_len().is_none())
        {
            break;
        }
        text.push(char::REPLACEMENT_CHARACTER);
    }
    if truncated {
        text.push_str("\n… Open the file to read the rest.");
    }
    text
}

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
        let text = guidance_text(&bytes, truncated);
        if name == "CLAUDE.md" && entries.get("AGENTS.md") == Some(&text) && !truncated {
            continue;
        }
        entries.insert(name.to_owned(), text);
    }
    entries
}

#[tauri::command]
pub async fn project_map(
    threads: State<'_, Arc<Threads>>,
    id: String,
    choice: Option<harness_contracts::MapChoice>,
) -> Result<harness_contracts::MapStatus, String> {
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = deps.store().meta(&id).map_err(|error| error.to_string())?;
        let project = meta
            .project
            .as_deref()
            .ok_or("This thread has no project.")?;
        harness_core::memory::map_status(&deps.home, Path::new(project), choice)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn project_context(
    threads: State<'_, Arc<Threads>>,
    id: String,
) -> Result<ProjectContext, String> {
    let workers = threads.project_workers(&id);
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || read_context(&deps, &id, workers.as_ref()))
        .await
        .map_err(|error| error.to_string())?
}

fn read_context(
    deps: &session::SessionDeps,
    id: &str,
    workers: Option<&harness_core::workers::Workers>,
) -> Result<ProjectContext, String> {
    let meta = deps.store().meta(id).map_err(|error| error.to_string())?;
    let project = meta.project.as_deref().map(Path::new);
    let settings = settings::load_for_project(&deps.home.join("settings.json"), project)?;
    let choices = session::worker_choices(deps.probe.as_ref(), &deps.providers, &settings.pickers);
    let available_providers = choices
        .iter()
        .filter(|choice| {
            choice.available && settings::check_provider(&settings, &choice.provider).is_ok()
        })
        .map(|choice| choice.provider.clone())
        .collect();
    let overrides = workers
        .map(harness_core::workers::Workers::overrides)
        .unwrap_or_default();
    let routes = Role::ALL
        .into_iter()
        .map(|role| {
            let route = match workers {
                Some(active) => active.route_with_settings(role, &settings),
                None => Ok((
                    settings::role_assignment(&settings, role, &meta.provider),
                    "Configured default. Rechecked when the session opens.".into(),
                )),
            };
            let (assignment, reason) = match route.and_then(|(assignment, reason)| {
                settings::check_provider(&settings, &assignment.provider)?;
                Ok((assignment, reason))
            }) {
                Ok((assignment, reason)) => (Some(assignment), reason),
                Err(reason) => (None, reason),
            };
            ProjectRoute {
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
        pending_servers: match project {
            Some(folder) => settings::pending_servers(&deps.settings, folder)?,
            None => Vec::new(),
        },
    })
}

/// Whether the project names MCP servers the user has not approved, for a mark before they look.
#[tauri::command(async)]
pub fn project_servers_wait(threads: State<'_, Arc<Threads>>, id: String) -> Result<bool, String> {
    let deps = threads.deps();
    let meta = deps.store().meta(&id).map_err(|error| error.to_string())?;
    let Some(project) = meta.project else {
        return Ok(false);
    };
    settings::pending_servers(&deps.settings, Path::new(&project))
        .map(|servers| !servers.is_empty())
}

/// The user read these servers and lets this project's agents start them.
#[tauri::command]
pub async fn approve_project_servers(
    threads: State<'_, Arc<Threads>>,
    id: String,
    servers: Vec<harness_contracts::ExtraMcpServer>,
) -> Result<(), String> {
    let deps = threads.deps();
    tauri::async_runtime::spawn_blocking(move || {
        let meta = deps.store().meta(&id).map_err(|error| error.to_string())?;
        let project = meta.project.ok_or("This thread has no project.")?;
        settings::approve_servers(&deps.home, Path::new(&project), servers)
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
        .override_provider(role.name(), provider)?;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[tokio::test]
    async fn live_routes_follow_project_provider_restrictions() {
        use harness_contracts::{
            CapabilityMatrix, CheckId, CheckResult, CheckStatus, ModelOption, ProviderDefinition,
            ProviderReport, ProviderStatus, Settings, ThreadEvent, WorkerState,
        };
        use harness_core::mcp::McpServer;
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("home");
        let project = temp.path().join("project");
        fs::create_dir_all(project.join(".harness")).unwrap();
        let policy = project.join(".harness/settings.json");
        fs::write(&policy, "{}").unwrap();
        let work = temp.path().join("skills/work");
        fs::create_dir_all(&work).unwrap();
        fs::write(work.join("SKILL.md"), "# Work").unwrap();
        let mut settings = Settings::default();
        settings.agent_os.path = Some(temp.path().display().to_string());
        let provider = ProviderDefinition {
            id: "fake".into(),
            command: "unused".into(),
            args: vec![],
            env: Default::default(),
            login_hint: None,
        };
        let report = ProviderReport {
            launch_id: Some(harness_core::versions::launch_id(&provider)),
            provider: provider.id.clone(),
            command: String::new(),
            status: ProviderStatus::Ready,
            status_detail: String::new(),
            agent: None,
            protocol_version: Some(1),
            load_session: true,
            modes: vec!["default".into()],
            gate_mode: Some("default".into()),
            read_only_mode: None,
            models: ["a", "b"]
                .into_iter()
                .map(|name| ModelOption {
                    id: name.into(),
                    name: name.into(),
                })
                .collect(),
            default_model: None,
            thought_levels: vec![],
            default_thought_level: None,
            checks: vec![CheckResult {
                id: CheckId::McpTool,
                title: CheckId::McpTool.title().into(),
                status: CheckStatus::Pass,
                detail: String::new(),
                ms: None,
            }],
            peak_memory_bytes: None,
            cpu_time_ms: None,
        };
        let deps = session::SessionDeps {
            legacy_workflow: false,
            home,
            mcp: Arc::new(McpServer::start(&settings.mcp).await.unwrap()),
            settings,
            providers: vec![provider],
            probe: Some(CapabilityMatrix {
                date: String::new(),
                os: String::new(),
                harness_version: String::new(),
                providers: vec![report],
            }),
            notify: None,
            live: None,
        };
        let mut thread = deps
            .store()
            .create("Routing", "fake", project.to_str())
            .unwrap();
        for (model, state) in [("a", WorkerState::Done), ("b", WorkerState::Failed)] {
            thread
                .append(ThreadEvent::WorkerStarted {
                    worker: model.into(),
                    role: Role::Reader,
                    provider: "fake".into(),
                    model: Some(model.into()),
                    model_set: true,
                })
                .unwrap();
            thread
                .append(ThreadEvent::WorkerFinished {
                    worker: model.into(),
                    state,
                    files: vec![],
                    report: String::new(),
                })
                .unwrap();
        }
        let id = thread.meta().id.clone();
        drop(thread);
        let session = session::ThreadSession::open(deps.clone(), &id).unwrap();
        let read = || read_context(&deps, &id, Some(session.workers())).unwrap();
        let read_reader = || {
            read()
                .routes
                .into_iter()
                .find(|r| r.role == Role::Reader)
                .unwrap()
        };
        let keep = |models: &[&str]| {
            fs::write(
                &policy,
                serde_json::json!({"pickers":{"fake":{"models":models}}}).to_string(),
            )
            .unwrap()
        };
        keep(&["gone"]);
        for context in [read(), read_context(&deps, &id, None).unwrap()] {
            assert!(context.available_providers.is_empty());
        }
        fs::write(&policy, r#"{"roles":{"reader":{"model":"b"}}}"#).unwrap();
        assert_eq!(
            read_reader().assignment.as_ref().unwrap().model.as_deref(),
            Some("b")
        );
        fs::write(&policy, r#"{"roles":{"allowedProviders":["other"]}}"#).unwrap();
        let after = read();
        assert!(after.available_providers.is_empty());
        assert!(after.routes.iter().all(|route| route.assignment.is_none()));
        session.close().await;
    }

    #[test]
    fn guidance_marks_a_byte_cut_without_inventing_a_broken_character() {
        let marker = "\n… Open the file to read the rest.";
        for ch in ["é", "€", "🦀"] {
            let input = format!("text{ch}");
            for cut in 5..input.len() {
                assert_eq!(
                    guidance_text(&input.as_bytes()[..cut], true),
                    format!("text{marker}")
                );
            }
            assert_eq!(
                guidance_text(input.as_bytes(), true),
                format!("{input}{marker}")
            );
        }
        let mut long = vec![b'a'; 4_000_000];
        long.push(0xff);
        assert!(guidance_text(&long, true).ends_with(&format!("�{marker}")));
        let malformed = b"\xffA\xe2\x82";
        assert_eq!(guidance_text(malformed, true), format!("�A{marker}"));
        assert_eq!(guidance_text(malformed, false), "�A�");
        assert_eq!(guidance_text(b"\xc3x\xff", true), format!("�x�{marker}"));
    }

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

/// The new-thread folder picker: the folders in `path`, or the places to start from.
#[tauri::command(async)]
pub fn list_folders(path: Option<String>) -> Result<harness_contracts::FolderListing, String> {
    let home = std::env::home_dir();
    harness_core::folders::list(path.as_deref().map(std::path::Path::new), home.as_deref())
}

/// Why a thread's folder cannot be used now, for the line under its composer.
#[tauri::command(async)]
pub fn folder_trouble(path: String) -> Option<String> {
    harness_core::folders::trouble(std::path::Path::new(&path))
}
