//! A provider's configured adapter is a candidate until it passes the thread checks.
use crate::{adapters, probe, session::main_agent_choices};
use harness_contracts::{
    CapabilityMatrix, ProviderDefinition, ProviderReport, ProviderVersion, VersionAction,
    VersionState,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::Path};

#[derive(Clone, Serialize, Deserialize)]
struct Checked {
    version: String,
    report: ProviderReport,
    date: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct History {
    active: Option<Checked>,
    previous: Option<Checked>,
    candidate: Option<Checked>,
    pinned: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Versions(BTreeMap<String, History>);

fn version(def: &ProviderDefinition) -> String {
    adapters::npm_package(def)
        .map(|(_, v)| v)
        .unwrap_or_else(|| "Installed".into())
}

fn at(def: &ProviderDefinition, v: &str) -> ProviderDefinition {
    let mut launch = def.clone();
    if let Some((package, current)) = adapters::npm_package(def)
        && let Some(arg) = launch
            .args
            .iter_mut()
            .find(|arg| **arg == format!("{package}@{current}"))
    {
        *arg = format!("{package}@{v}");
    }
    launch
}

// Only the exact npm version is interchangeable. Never persist provider environment values.
fn key(def: &ProviderDefinition) -> String {
    let mut identity = at(def, "version");
    identity.login_hint = None;
    let mut hash = Sha256::new();
    hash.update([u8::from(adapters::npm_package(def).is_some())]);
    hash.update(serde_json::to_vec(&identity).expect("serializable provider"));
    if adapters::npm_package(def).is_none() {
        let path = def
            .env
            .get("PATH")
            .map(std::ffi::OsString::from)
            .or_else(|| std::env::var_os("PATH"))
            .unwrap_or_default();
        let executable = std::env::split_paths(&path)
            .flat_map(|dir| {
                let file = dir.join(&def.command);
                let mut names = vec![file.clone()];
                if cfg!(windows) && file.extension().is_none() {
                    names.extend(["exe", "cmd", "bat"].map(|ext| file.with_extension(ext)));
                }
                names
            })
            .find(|p| p.is_file());
        if let Some(file) = executable
            && let Ok(meta) = file.metadata()
        {
            hash.update(format!(
                "{file:?}/{:?}/{}",
                meta.modified().ok(),
                meta.len()
            ));
        }
    }
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn problem(def: &ProviderDefinition, checked: &Checked) -> Option<String> {
    let matrix = probe::with_report(None, checked.report.clone(), std::slice::from_ref(def));
    main_agent_choices(Some(&matrix), std::slice::from_ref(def))
        .remove(0)
        .reason
}

impl Versions {
    pub fn load(
        home: &Path,
        defs: &[ProviderDefinition],
        legacy: Option<CapabilityMatrix>,
    ) -> Result<Self, String> {
        let path = home.join("probe/versions.json");
        let mut versions: Self = match std::fs::read(&path) {
            Ok(bytes) => {
                let saved = serde_json::from_slice(&bytes)
                    .map_err(|e| format!("{}: {e}", path.display()))?;
                let modified = |file: &Path| file.metadata().and_then(|m| m.modified()).ok();
                if modified(&home.join("probe/latest.json")) <= modified(&path) {
                    return Ok(saved);
                }
                saved
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Self::default(),
            Err(e) => return Err(e.to_string()),
        };
        let mut imported = false;
        if let Some(matrix) = legacy {
            for def in defs {
                if !def.env.is_empty() || adapters::npm_package(def).is_none() {
                    continue;
                }
                let resolved = adapters::resolve(home, std::slice::from_ref(def));
                let matches = |report: &&ProviderReport| {
                    report.provider == def.id
                        && [def, &resolved[0]].iter().any(|d| {
                            std::iter::once(&d.command)
                                .chain(&d.args)
                                .cloned()
                                .collect::<Vec<_>>()
                                .join(" ")
                                == report.command
                        })
                };
                if let Some(report) = matrix.providers.iter().find(matches) {
                    versions.record(def, report.clone(), &matrix.date);
                    imported = true;
                }
            }
        }
        if imported {
            versions.save(home)?;
        }
        Ok(versions)
    }

    pub fn save(&self, home: &Path) -> Result<(), String> {
        let dir = home.join("probe");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut tmp, self).map_err(|e| e.to_string())?;
        tmp.persist(dir.join("versions.json"))
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn needs_check(&self, def: &ProviderDefinition, action: VersionAction) -> bool {
        let view = self.view(def);
        !view.pinned
            && (view.state == VersionState::Pending
                || (action == VersionAction::Sync && view.state == VersionState::Failed))
    }

    pub fn view(&self, def: &ProviderDefinition) -> ProviderVersion {
        let h = self.0.get(&key(def)).cloned().unwrap_or_default();
        let target = version(def);
        let candidate = h.candidate.filter(|c| c.version == target);
        let problem = candidate.as_ref().and_then(|c| problem(def, c));
        let state = if problem.is_some() {
            VersionState::Failed
        } else if h.active.as_ref().is_some_and(|a| a.version == target) {
            VersionState::Current
        } else if candidate.is_some() {
            VersionState::Verified
        } else {
            VersionState::Pending
        };
        let managed = adapters::npm_package(def).is_some();
        let can_pin = managed && h.active.is_some();
        ProviderVersion {
            provider: def.id.clone(),
            target,
            state,
            problem,
            active: h.active.map(|a| {
                if managed {
                    a.version
                } else {
                    a.report.agent.unwrap_or(a.version)
                }
            }),
            previous: h.previous.map(|a| a.version),
            pinned: h.pinned,
            can_pin,
        }
    }

    pub fn active_launch(&self, def: &ProviderDefinition) -> ProviderDefinition {
        self.0
            .get(&key(def))
            .and_then(|h| h.active.as_ref())
            .map_or_else(|| def.clone(), |a| at(def, &a.version))
    }

    pub fn snapshot(
        &self,
        defs: &[ProviderDefinition],
    ) -> (Vec<ProviderDefinition>, Option<CapabilityMatrix>) {
        let mut matrix = None;
        let mut date = String::new();
        let mut launches = Vec::new();
        for def in defs {
            let h = self.0.get(&key(def));
            let active = h.and_then(|h| h.active.as_ref());
            launches.push(active.map_or_else(|| def.clone(), |a| at(def, &a.version)));
            let failed = h
                .and_then(|h| h.candidate.as_ref())
                .filter(|c| c.version == version(def) && problem(def, c).is_some());
            if let Some(c) = active.or(failed) {
                date = date.max(c.date.clone());
                matrix = Some(probe::with_report(matrix, c.report.clone(), defs));
            }
        }
        if let Some(m) = &mut matrix {
            m.date = date;
        }
        (launches, matrix)
    }

    pub fn record(&mut self, def: &ProviderDefinition, report: ProviderReport, date: &str) {
        let checked = Checked {
            version: version(def),
            report,
            date: date.into(),
        };
        let h = self.0.entry(key(def)).or_default();
        if h.previous
            .as_ref()
            .is_some_and(|c| c.version == checked.version)
        {
            h.previous = None;
        }
        if problem(def, &checked).is_none()
            && h.active
                .as_ref()
                .is_none_or(|a| a.version == checked.version)
        {
            h.active = Some(checked);
            if h.candidate
                .as_ref()
                .is_some_and(|c| c.version == version(def))
            {
                h.candidate = None;
            }
        } else {
            if h.active
                .as_ref()
                .is_some_and(|a| a.version == checked.version)
            {
                h.active = h.previous.take();
                h.pinned = false;
            }
            h.candidate = Some(checked);
        }
    }

    pub fn change(
        &mut self,
        def: &ProviderDefinition,
        action: VersionAction,
    ) -> Result<(), String> {
        let view = self.view(def);
        let h = self.0.entry(key(def)).or_default();
        match action {
            VersionAction::Pin if view.can_pin => h.pinned = true,
            VersionAction::Unpin => h.pinned = false,
            VersionAction::Activate if !h.pinned && view.state == VersionState::Verified => {
                h.previous = h.active.take();
                h.active = h.candidate.take();
            }
            VersionAction::Rollback if h.previous.is_some() => {
                let old = h.active.take();
                h.active = h.previous.take();
                if old.as_ref().is_some_and(|c| c.version == view.target) {
                    h.candidate = old;
                }
                h.pinned = true;
            }
            _ => return Err("This adapter version is not available for that action".into()),
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::{CheckId, CheckResult, CheckStatus, ProviderStatus, VersionAction::*};

    fn report(def: &ProviderDefinition) -> ProviderReport {
        ProviderReport {
            provider: def.id.clone(),
            command: format!("{} {}", def.command, def.args.join(" ")),
            status: ProviderStatus::Ready,
            status_detail: String::new(),
            agent: None,
            protocol_version: None,
            load_session: false,
            modes: vec![],
            gate_mode: Some("guarded".into()),
            models: vec![],
            default_model: None,
            thought_levels: vec![],
            default_thought_level: None,
            checks: vec![CheckResult {
                id: CheckId::McpTool,
                title: String::new(),
                status: CheckStatus::Pass,
                detail: String::new(),
                ms: None,
            }],
            peak_memory_bytes: None,
            cpu_time_ms: None,
        }
    }

    #[test]
    fn candidate_failure_restart_switch_and_rollback_preserve_the_verified_launch() {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let mut v = Versions::default();
        v.record(&old, report(&old), "yesterday");
        assert!(!v.needs_check(&old, Background));
        assert!(!v.needs_check(&old, Sync));
        assert!(v.needs_check(&new, Background));
        v.change(&new, Pin).unwrap();
        assert!(!v.needs_check(&new, Background));
        assert!(!v.needs_check(&new, Sync));
        v.change(&new, Unpin).unwrap();
        v.save(home.path()).unwrap();
        let defs = std::slice::from_ref(&new);
        let mut v = Versions::load(home.path(), defs, None).unwrap();
        assert_eq!(v.view(&new).state, VersionState::Pending);
        assert_eq!(v.snapshot(defs).0, std::slice::from_ref(&old));
        let mut failed = report(&new);
        failed.checks.clear();
        v.record(&new, failed, "today");
        assert_eq!(v.view(&new).state, VersionState::Failed);
        assert!(v.change(&new, Activate).is_err());
        assert!(!v.needs_check(&new, Background));
        assert!(v.needs_check(&new, Sync));
        assert_eq!(v.snapshot(defs).1.unwrap().providers, [report(&old)]);
        v.record(&new, report(&new), "today");
        assert_eq!(v.view(&new).state, VersionState::Verified);
        v.change(&new, Pin).unwrap();
        assert!(v.change(&new, Activate).is_err());
        v.change(&new, Unpin).unwrap();
        v.change(&new, Activate).unwrap();
        assert_eq!(v.snapshot(defs).0, defs);
        v.change(&new, Rollback).unwrap();
        v.save(home.path()).unwrap();
        let v = Versions::load(home.path(), defs, None).unwrap();
        assert!(v.view(&new).pinned);
        assert_eq!(v.snapshot(defs).0, [old]);
        assert_eq!(v.view(&new).state, VersionState::Verified);
    }

    #[test]
    fn migration_requires_an_exact_command_and_survives_an_interrupted_update() {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let matrix = probe::with_report(None, report(&old), std::slice::from_ref(&old));
        let v = Versions::load(
            home.path(),
            std::slice::from_ref(&new),
            Some(matrix.clone()),
        )
        .unwrap();
        assert!(v.view(&new).active.is_none());
        let v = Versions::load(home.path(), std::slice::from_ref(&old), Some(matrix)).unwrap();
        assert_eq!(v.view(&old).state, VersionState::Current);
        let v = Versions::load(home.path(), std::slice::from_ref(&new), None).unwrap();
        assert_eq!(v.active_launch(&new), old);
        assert!(v.needs_check(&new, Background));
    }

    #[test]
    fn changed_configuration_and_missing_gate_never_inherit_approval() {
        let mut def = crate::providers::builtin().remove(1);
        let mut v = Versions::default();
        v.record(&def, report(&def), "today");
        def.env.insert("PROFILE".into(), "another".into());
        assert!(v.snapshot(std::slice::from_ref(&def)).1.is_none());
        let mut failed = report(&def);
        failed.gate_mode = None;
        v.record(&def, failed, "today");
        assert!(v.view(&def).active.is_none());
        assert!(!serde_json::to_string(&v).unwrap().contains("another"));
    }
}
