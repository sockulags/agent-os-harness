//! Reads `settings.json` from the Harness home folder, and a project's `.harness/settings.json`
//! on top of it.

use std::path::{Path, PathBuf};

use harness_contracts::{Role, RoleAssignment, Settings};
use serde_json::Value;

use crate::paths;

mod last_good;
mod limits;
pub(crate) use last_good::load_or_last_good;
pub use last_good::{keep, load_for_start};
mod reload;
pub use limits::{approve_servers, pending_servers};
pub use reload::SettingsReader;

/// Settings from the Harness home folder, or the defaults when there is no file.
pub fn load() -> Result<Settings, String> {
    match paths::harness_home() {
        Some(home) => load_from(&home.join("settings.json")),
        None => Ok(Settings::default()),
    }
}

pub fn load_from(path: &Path) -> Result<Settings, String> {
    parse(read_value(path)?, path)
}

/// The global settings with the project's `.harness/settings.json` laid over them key by key.
pub fn load_for_project(global: &Path, project: Option<&Path>) -> Result<Settings, String> {
    let merged = read_value(global)?;
    let Some(project) = project else {
        return parse(merged, global);
    };
    for_project(&parse(merged, global)?, project)
}

/// A project's own settings file. A parallel thread's copy uses its origin's file.
pub fn project_file(project: &Path) -> PathBuf {
    at_origin(&crate::worktree::origin_project(project))
}

fn at_origin(origin: &Path) -> PathBuf {
    origin.join(".harness").join("settings.json")
}

/// `base` with the project's `.harness/settings.json` laid over it key by key.
pub fn for_project(base: &Settings, project: &Path) -> Result<Settings, String> {
    let local = project_file(project);
    merge_project(base, project, &local, read_value(&local)?)
}

pub(crate) fn for_prepared(
    base: &Settings,
    checked: &crate::worktree::CheckedCheckout,
) -> Result<Settings, String> {
    let local = project_file(&checked.source);
    merge_project(base, &checked.path, &local, read_value(&local)?)
}

pub(crate) struct WorkerSettings {
    pub settings: Settings,
    pub project_model: bool,
}

pub(crate) fn worker_settings(
    global: &Path,
    project: &Path,
    role: Role,
) -> Result<WorkerSettings, String> {
    worker_admission(global, project, role).map(|(_, settings)| settings)
}

// Keep the project used to load settings and reserve a slot identical within
// one attempt. A subsequent wake must resolve Git and read both files again.
pub(crate) fn worker_admission(
    global: &Path,
    project: &Path,
    role: Role,
) -> Result<(PathBuf, WorkerSettings), String> {
    let origin = crate::worktree::origin_project(project);
    let local = at_origin(&origin);
    let values = read_value(&local)?;
    let project_model = values["roles"][role.name()]["model"].is_string();
    let settings = merge_project(&load_from(global)?, project, &local, values)?;
    Ok((
        origin,
        WorkerSettings {
            settings,
            project_model,
        },
    ))
}

fn merge_project(
    base: &Settings,
    project: &Path,
    local: &Path,
    values: Value,
) -> Result<Settings, String> {
    // Always read the project file. An absent or empty overlay needs no
    // conversion of every global setting to JSON and back for each agent.
    let mut effective = if values.as_object().is_some_and(|map| map.is_empty()) {
        validate_routes(base).map_err(|reason| format!("{}: {reason}", local.display()))?;
        base.clone()
    } else {
        let mut merged = serde_json::to_value(base)
            .map_err(|error| format!("could not encode the settings: {error}"))?;
        // A project cannot grant itself access or replace the user's choices.
        let mut values = values;
        if let Some(gate) = values.get_mut("gate").and_then(Value::as_object_mut) {
            gate.remove("permissions");
        }
        overlay(&mut merged, values);
        let mut effective = parse(merged, local)?;
        effective
            .roles
            .reserve_models
            .clone_from(&base.roles.reserve_models);
        effective.addons.clone_from(&base.addons);
        limits::hold(&mut effective, base, local);
        effective
    };
    // A project may narrow the account's list, never widen it or clear it with null.
    let inherited = crate::worktree::thread_providers(project)?;
    for global in [base.roles.allowed_providers.as_ref(), inherited.as_ref()]
        .into_iter()
        .flatten()
    {
        match &mut effective.roles.allowed_providers {
            Some(local) => local.retain(|id| global.contains(id)),
            None => effective.roles.allowed_providers = Some(global.clone()),
        }
    }
    Ok(effective)
}

/// The global settings file, under the Harness home folder.
pub fn global_file() -> Option<std::path::PathBuf> {
    paths::harness_home().map(|home| home.join("settings.json"))
}

fn read_text(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("could not read {}: {error}", path.display())),
    }
}

pub(crate) fn read_value(path: &Path) -> Result<Value, String> {
    decode(path, read_text(path)?.as_deref())
}

fn decode(path: &Path, text: Option<&str>) -> Result<Value, String> {
    match text {
        Some(text) => serde_json::from_str(text)
            .map_err(|error| format!("{} has an error: {error}", path.display())),
        None => Ok(Value::Object(Default::default())),
    }
}

fn parse(value: Value, path: &Path) -> Result<Settings, String> {
    let settings: Settings = serde_json::from_value(value)
        .map_err(|error| format!("{} has an error: {error}", path.display()))?;
    validate_routes(&settings).map_err(|reason| format!("{}: {reason}", path.display()))?;
    Ok(settings)
}

pub(crate) fn validate_routes(settings: &Settings) -> Result<(), String> {
    for (role, reserve) in settings.roles.reserve_models.iter().flatten() {
        let valid = |id: &String| !id.is_empty() && id.trim() == id;
        if Role::from_name(role).is_none()
            || !reserve.provider.as_ref().is_some_and(valid)
            || !reserve.model.as_ref().is_some_and(valid)
        {
            return Err(
                "roles.reserveModels needs a provider and model ID for each worker role.".into(),
            );
        }
    }
    if let Some(ids) = &settings.roles.allowed_providers {
        for (index, id) in ids.iter().enumerate() {
            if id.is_empty() || id.trim() != id || ids[..index].contains(id) {
                return Err("roles.allowedProviders needs distinct, nonempty provider IDs".into());
            }
        }
    }
    Ok(())
}

pub fn check_provider(settings: &Settings, provider: &str) -> Result<(), String> {
    if settings
        .roles
        .allowed_providers
        .as_ref()
        .is_some_and(|ids| !ids.iter().any(|id| id == provider))
    {
        return Err(format!(
            "Project policy excludes {provider} (roles.allowedProviders)."
        ));
    }
    Ok(())
}

/// Objects merge key by key; anything else in `over` replaces what is in `base`.
fn overlay(base: &mut Value, over: Value) {
    match (base, over) {
        (Value::Object(base), Value::Object(over)) => {
            for (key, value) in over {
                match base.get_mut(&key) {
                    Some(existing) => overlay(existing, value),
                    None => {
                        base.insert(key, value);
                    }
                }
            }
        }
        (base, over) => *base = over,
    }
}

/// The provider and model a role runs on in a thread whose main agent is `main_provider`.
pub fn role_assignment(settings: &Settings, role: Role, main_provider: &str) -> RoleAssignment {
    let setting = settings.roles.get(role);
    RoleAssignment {
        role,
        provider: setting
            .and_then(|setting| setting.provider.clone())
            .unwrap_or_else(|| main_provider.to_owned()),
        model: setting.and_then(|setting| setting.model.clone()),
        thought_level: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_overlay_still_checks_inherited_policy_and_reloads_changes() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("thread-worktrees/thread-test");
        std::fs::create_dir_all(project.join(".harness")).unwrap();
        let local = project.join(".harness/settings.json");
        let mut base = Settings::default();
        base.roles.allowed_providers = Some(vec!["a".into(), "b".into()]);
        let load = |base: &Settings| merge_project(base, &project, &local, read_value(&local)?);
        assert_eq!(load(&base).unwrap(), base);
        let sidecar = project.with_extension("providers.json");
        std::fs::write(&sidecar, r#"["b","c"]"#).unwrap();
        std::fs::write(&local, "{}").unwrap();
        assert_eq!(load(&base).unwrap().roles.allowed_providers.unwrap(), ["b"]);
        std::fs::write(&local, r#"{"roles":{"allowedProviders":["a"]}}"#).unwrap();
        assert!(
            load(&base)
                .unwrap()
                .roles
                .allowed_providers
                .unwrap()
                .is_empty()
        );
        std::fs::write(&local, "null").unwrap();
        assert!(load(&base).is_err());
        std::fs::remove_file(&local).unwrap();
        base.roles.allowed_providers = Some(vec!["x".into(), "x".into()]);
        assert!(load(&base).is_err());
    }

    #[test]
    fn missing_values_take_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        assert_eq!(load_from(&path).unwrap(), Settings::default());
        assert!(
            Settings::default()
                .updates
                .endpoint
                .unwrap()
                .ends_with("/releases/latest/download/latest.json")
        );

        std::fs::write(
            &path,
            r#"{"updates": {"endpoint": "https://example.test/latest.json"}}"#,
        )
        .unwrap();
        let settings = load_from(&path).unwrap();
        assert_eq!(
            settings.updates.endpoint.as_deref(),
            Some("https://example.test/latest.json")
        );
        assert_eq!(settings.updates.check_delay_seconds, 600);
        assert_eq!(settings.agents.idle_stop_seconds, 300);

        std::fs::write(&path, r#"{"updates": {"checkDelaySecond": 5}}"#).unwrap();
        assert!(load_from(&path).is_ok(), "unknown keys are ignored for now");
    }

    #[test]
    fn project_routes_can_only_narrow_global_routes() {
        let home = tempfile::tempdir().unwrap();
        let global = home.path().join("settings.json");
        std::fs::write(
            &global,
            r#"{"roles":{"allowedProviders":["codex","claude"]}}"#,
        )
        .unwrap();
        let dir = home.path().join(".harness");
        std::fs::create_dir(&dir).unwrap();
        let local = dir.join("settings.json");
        let load = || load_for_project(&global, Some(home.path()));
        std::fs::write(
            &local,
            r#"{"roles":{"allowedProviders":["gemini","codex"]}}"#,
        )
        .unwrap();
        let settings = load().unwrap();
        assert!(check_provider(&settings, "gemini").is_err());
        assert!(check_provider(&settings, "claude").is_err());
        assert!(check_provider(&settings, "codex").is_ok());
        std::fs::write(&local, r#"{"roles":{"allowedProviders":null}}"#).unwrap();
        assert!(check_provider(&load().unwrap(), "gemini").is_err());
        std::fs::write(&local, r#"{"roles":{"allowedProviders":[]}}"#).unwrap();
        assert!(check_provider(&load().unwrap(), "codex").is_err());
        std::fs::write(&local, r#"{"roles":{"allowedProviders":[""]}}"#).unwrap();
        assert!(load().is_err());
    }

    #[test]
    fn a_project_file_overrides_the_global_one_key_by_key() {
        let home = tempfile::tempdir().unwrap();
        let global = home.path().join("settings.json");
        std::fs::write(
            &global,
            r#"{"roles": {"builder": {"provider": "claude", "model": "opus"}, "reviewer": {"provider": "codex"}},
               "workers": {"maxParallel": 3},
               "checks": {"commands": {"test": "cargo test"}}}"#,
        )
        .unwrap();
        let project = tempfile::tempdir().unwrap();

        let without = load_for_project(&global, Some(project.path())).unwrap();
        assert_eq!(
            without,
            load_from(&global).unwrap(),
            "no project file changes nothing"
        );

        std::fs::create_dir(project.path().join(".harness")).unwrap();
        std::fs::write(
            project.path().join(".harness").join("settings.json"),
            r#"{"roles": {"builder": {"provider": "codex"}},
               "checks": {"commands": {"lint": "pnpm lint"}, "tailLines": 10}}"#,
        )
        .unwrap();
        let settings = load_for_project(&global, Some(project.path())).unwrap();
        let builder = settings.roles.builder.clone().unwrap();
        assert_eq!(builder.provider.as_deref(), Some("codex"));
        assert_eq!(
            builder.model.as_deref(),
            Some("opus"),
            "keys the project leaves out stay"
        );
        assert_eq!(
            settings
                .roles
                .reviewer
                .as_ref()
                .unwrap()
                .provider
                .as_deref(),
            Some("codex")
        );
        assert_eq!(settings.workers.max_parallel, 3);
        assert_eq!(settings.workers.wait_seconds, 45);
        assert!(settings.roles.reviewer_other_provider);
        assert_eq!(
            settings.checks.commands.keys().collect::<Vec<_>>(),
            ["lint", "test"]
        );
        assert_eq!(settings.checks.tail_lines, 10);

        assert_eq!(
            load_for_project(&global, None).unwrap(),
            load_from(&global).unwrap()
        );
        assert_eq!(
            for_project(&load_from(&global).unwrap(), project.path()).unwrap(),
            settings,
            "laying the file over loaded settings gives the same"
        );
    }

    #[test]
    fn a_broken_project_file_names_itself() {
        let home = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        std::fs::create_dir(project.path().join(".harness")).unwrap();
        std::fs::write(project.path().join(".harness").join("settings.json"), "{").unwrap();
        let error =
            load_for_project(&home.path().join("settings.json"), Some(project.path())).unwrap_err();
        assert!(error.contains(".harness"), "{error}");
    }

    #[test]
    fn a_role_without_an_entry_runs_on_the_main_agents_provider() {
        let mut settings = Settings::default();
        settings.roles.builder = Some(harness_contracts::RoleSetting {
            provider: Some("codex".into()),
            model: Some("gpt-5.5".into()),
        });
        settings.roles.reader = Some(harness_contracts::RoleSetting {
            provider: None,
            model: Some("haiku".into()),
        });

        let builder = role_assignment(&settings, Role::Builder, "claude");
        assert_eq!(builder.provider, "codex");
        assert_eq!(builder.model.as_deref(), Some("gpt-5.5"));
        let reader = role_assignment(&settings, Role::Reader, "claude");
        assert_eq!(reader.provider, "claude");
        assert_eq!(reader.model.as_deref(), Some("haiku"));
        let reviewer = role_assignment(&settings, Role::Reviewer, "gemini");
        assert_eq!(reviewer.provider, "gemini");
        assert_eq!(reviewer.model, None);
    }

    #[test]
    fn role_names_match_the_beta_files() {
        for (role, name) in [
            (Role::Reader, "reader"),
            (Role::Builder, "builder"),
            (Role::Verifier, "verifier"),
            (Role::Reviewer, "reviewer"),
            (Role::Judge, "judge"),
        ] {
            assert_eq!(role.name(), name);
            assert_eq!(Role::from_name(name), Some(role));
        }
        assert_eq!(Role::from_name("coordinator"), None);
    }
}
