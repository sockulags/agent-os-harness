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
    // Use the very launch that passed. Never serialize its environment.
    #[serde(skip)]
    launch: Option<ProviderDefinition>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct History {
    active: Option<Checked>,
    previous: Option<Checked>,
    candidate: Option<Checked>,
    #[serde(default)]
    failed: Option<Checked>,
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
    // Earlier histories could contain approvals inferred from ambiguous command lines.
    hash.update(b"structured-launch-v1");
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

pub fn launch_id(def: &ProviderDefinition) -> String {
    format!("{}:{}", key(def), version(def))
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
        mut legacy: Option<CapabilityMatrix>,
    ) -> Result<Self, String> {
        let path = home.join("probe/versions.json");
        let mut versions: Self = match std::fs::read(&path) {
            Ok(bytes) => {
                let saved = serde_json::from_slice(&bytes)
                    .map_err(|e| format!("{}: {e}", path.display()))?;
                let modified = |file: &Path| file.metadata().and_then(|m| m.modified()).ok();
                if modified(&home.join("probe/latest.json")) <= modified(&path) {
                    legacy = None;
                }
                saved
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Self::default(),
            Err(e) => return Err(e.to_string()),
        };
        versions.revalidate(home, defs);
        let mut imported = false;
        if let Some(matrix) = legacy {
            for def in defs {
                let launch = adapters::resolve(home, std::slice::from_ref(def)).remove(0);
                let id = launch_id(&launch);
                if let Some(report) = matrix
                    .providers
                    .iter()
                    .find(|r| r.provider == def.id && r.launch_id.as_ref() == Some(&id))
                {
                    versions.record(def, &launch, report.clone(), &matrix.date);
                    imported = true;
                }
            }
        }
        if imported {
            versions.save(home)?;
        }
        Ok(versions)
    }

    pub fn revalidate(&mut self, home: &Path, defs: &[ProviderDefinition]) -> bool {
        let mut changed = false;
        for def in defs {
            let Some(h) = self.0.get_mut(&key(def)) else {
                continue;
            };
            let validate = |checked: &mut Checked| {
                let configured = at(def, &checked.version);
                let launch = adapters::resolve(home, &[configured]).remove(0);
                let resolved = (checked.report.provider == def.id
                    && checked.report.launch_id.as_ref() == Some(&launch_id(&launch)))
                .then_some(launch);
                let changed = checked.launch != resolved;
                checked.launch = resolved;
                changed
            };
            if let Some(active) = &mut h.active {
                changed |= validate(active);
            }
            for slot in [&mut h.previous, &mut h.candidate, &mut h.failed] {
                if let Some(checked) = slot {
                    changed |= validate(checked);
                    if checked.launch.is_none() {
                        *slot = None;
                        changed = true;
                    }
                }
            }
        }
        changed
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

    pub fn check_targets(
        &self,
        def: &ProviderDefinition,
        action: VersionAction,
    ) -> Vec<ProviderDefinition> {
        let mut targets = Vec::new();
        if let Some(active) = self.0.get(&key(def)).and_then(|h| h.active.as_ref())
            && active.launch.is_none()
        {
            targets.push(at(def, &active.version));
        }
        let view = self.view(def);
        if !view.pinned
            && !targets.contains(def)
            && (view.state == VersionState::Pending
                || (action == VersionAction::Sync && view.state == VersionState::Failed))
        {
            targets.push(def.clone());
        }
        targets
    }

    pub fn view(&self, def: &ProviderDefinition) -> ProviderVersion {
        let h = self.0.get(&key(def)).cloned().unwrap_or_default();
        let target = version(def);
        let selected = h.active.as_ref();
        let active = selected.filter(|a| a.launch.is_some());
        let candidate = h.candidate.filter(|c| c.version == target);
        let problem = h
            .failed
            .as_ref()
            .filter(|c| {
                c.version == target
                    || (h.pinned && selected.is_some_and(|a| a.version == c.version))
            })
            .and_then(|c| problem(def, c));
        let state = if problem.is_some() {
            VersionState::Failed
        } else if active.is_some_and(|a| a.version == target) {
            VersionState::Current
        } else if candidate.is_some() {
            VersionState::Verified
        } else {
            VersionState::Pending
        };
        let managed = adapters::npm_package(def).is_some();
        let can_pin = managed && active.is_some();
        ProviderVersion {
            provider: def.id.clone(),
            target,
            state,
            problem,
            active: active.map(|a| {
                if managed {
                    a.version.clone()
                } else {
                    a.report.agent.as_ref().unwrap_or(&a.version).clone()
                }
            }),
            previous: h
                .previous
                .filter(|a| can_pin && a.launch.is_some())
                .map(|a| a.version),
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

    pub fn installation_targets(&self, defs: &[ProviderDefinition]) -> Vec<ProviderDefinition> {
        let mut install = Vec::new();
        for def in defs {
            let selected = self.active_launch(def);
            let include_upgrade =
                selected != *def && !self.0.get(&key(def)).is_some_and(|h| h.pinned);
            install.push(selected);
            if include_upgrade {
                install.push(def.clone());
            }
        }
        install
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
            let selected = h.and_then(|h| h.active.as_ref());
            let active = selected.filter(|a| a.launch.is_some());
            let launch = selected.map_or_else(
                || def.clone(),
                |a| a.launch.clone().unwrap_or_else(|| at(def, &a.version)),
            );
            let failed = h
                .and_then(|h| h.failed.as_ref())
                .filter(|c| c.version == version(&launch));
            launches.push(launch);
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

    pub fn record(
        &mut self,
        def: &ProviderDefinition,
        launch: &ProviderDefinition,
        report: ProviderReport,
        date: &str,
    ) -> bool {
        if report.provider != def.id || report.launch_id.as_ref() != Some(&launch_id(launch)) {
            return false;
        }
        let checked = Checked {
            launch: Some(launch.clone()),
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
        if h.candidate
            .as_ref()
            .is_some_and(|c| c.version == checked.version)
        {
            h.candidate = None;
        }
        let current = h
            .active
            .as_ref()
            .is_some_and(|a| a.version == checked.version);
        if problem(def, &checked).is_some() {
            let restoring_pin = h.pinned && h.active.as_ref().is_some_and(|a| a.launch.is_none());
            if current && !restoring_pin {
                h.active = h.previous.take();
                h.pinned = false;
            }
            h.failed = Some(checked);
            return false;
        }
        if h.failed
            .as_ref()
            .is_some_and(|c| c.version == checked.version)
        {
            h.failed = None;
        }
        if current || h.active.is_none() {
            h.active = Some(checked);
        } else {
            h.candidate = Some(checked);
        }
        true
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
                h.previous = h.active.take().filter(|a| a.launch.is_some());
                h.active = h.candidate.take();
            }
            VersionAction::Rollback if view.previous.is_some() => {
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
            launch_id: Some(launch_id(def)),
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
        v.record(&old, &old, report(&old), "yesterday");
        assert!(v.check_targets(&old, Background).is_empty());
        assert!(v.check_targets(&old, Sync).is_empty());
        assert_eq!(
            v.check_targets(&new, Background),
            std::slice::from_ref(&new)
        );
        v.change(&new, Pin).unwrap();
        assert!(v.check_targets(&new, Background).is_empty());
        assert!(v.check_targets(&new, Sync).is_empty());
        assert_eq!(
            v.installation_targets(std::slice::from_ref(&new)),
            std::slice::from_ref(&old)
        );
        v.change(&new, Unpin).unwrap();
        assert_eq!(
            v.installation_targets(std::slice::from_ref(&new)),
            [old.clone(), new.clone()]
        );
        v.save(home.path()).unwrap();
        let defs = std::slice::from_ref(&new);
        let mut v = Versions::load(home.path(), defs, None).unwrap();
        assert_eq!(v.view(&new).state, VersionState::Pending);
        assert_eq!(v.snapshot(defs).0, std::slice::from_ref(&old));
        let mut failed = report(&new);
        failed.checks.clear();
        v.record(&new, &new, failed, "today");
        assert_eq!(v.view(&new).state, VersionState::Failed);
        assert!(v.change(&new, Activate).is_err());
        assert!(v.check_targets(&new, Background).is_empty());
        assert_eq!(v.check_targets(&new, Sync), std::slice::from_ref(&new));
        assert_eq!(v.snapshot(defs).1.unwrap().providers, [report(&old)]);
        v.record(&new, &new, report(&new), "today");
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

    fn install_adapter(home: &Path, def: &ProviderDefinition) {
        let (package, version) = adapters::npm_package(def).unwrap();
        let root = adapters::folder(home, &package, &version)
            .join("node_modules")
            .join(package);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("index.js"), "").unwrap();
        std::fs::write(
            root.join("package.json"),
            serde_json::json!({"version": version, "bin": "index.js"}).to_string(),
        )
        .unwrap();
    }

    #[test]
    fn a_failed_fallback_does_not_unpin_a_missing_installation() {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let defs = std::slice::from_ref(&new);
        let mut v = Versions::default();
        install_adapter(home.path(), &old);
        let node = adapters::resolve(home.path(), std::slice::from_ref(&old)).remove(0);
        assert!(v.record(&old, &node, report(&node), "yesterday"));
        v.change(&old, Pin).unwrap();
        let missing = tempfile::tempdir().unwrap();
        v.revalidate(missing.path(), defs);
        let mut failed = report(&old);
        failed.gate_mode = None;
        assert!(!v.record(&old, &old, failed, "today"));
        assert!(v.view(&new).pinned);
        assert!(v.view(&new).problem.is_some());
        assert!(v.view(&new).active.is_none());
        assert_eq!(v.installation_targets(defs), std::slice::from_ref(&old));
        v.revalidate(home.path(), defs);
        assert_eq!(v.snapshot(defs).0, [node]);
        assert!(v.check_targets(&new, Background).is_empty());
    }

    #[test]
    fn rollback_is_hidden_until_the_changed_active_launch_is_verified() {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let defs = std::slice::from_ref(&new);
        let mut v = Versions::default();
        assert!(v.record(&old, &old, report(&old), "yesterday"));
        assert!(v.record(&new, &new, report(&new), "yesterday"));
        v.change(&new, Activate).unwrap();
        assert_eq!(v.view(&new).previous, Some(version(&old)));

        install_adapter(home.path(), &new);
        v.revalidate(home.path(), defs);
        assert!(v.view(&new).active.is_none());
        assert!(v.view(&new).previous.is_none());
        assert!(v.change(&new, Rollback).is_err());

        let node = adapters::resolve(home.path(), defs).remove(0);
        assert!(v.record(&new, &node, report(&node), "today"));
        assert_eq!(v.view(&new).previous, Some(version(&old)));
        v.change(&new, Rollback).unwrap();
        assert_eq!(v.active_launch(&new), old);
    }

    #[test]
    fn activating_a_candidate_does_not_offer_an_unverified_launch_for_rollback() {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let defs = std::slice::from_ref(&new);
        let mut v = Versions::default();
        assert!(v.record(&old, &old, report(&old), "yesterday"));
        assert!(v.record(&new, &new, report(&new), "yesterday"));
        v.save(home.path()).unwrap();
        install_adapter(home.path(), &old);
        let mut v = Versions::load(home.path(), defs, None).unwrap();
        assert!(v.view(&new).active.is_none());
        assert_eq!(v.view(&new).state, VersionState::Verified);
        v.change(&new, Activate).unwrap();
        assert!(v.view(&new).previous.is_none());
        assert!(v.change(&new, Rollback).is_err());
        assert_eq!(v.snapshot(defs).1.unwrap().providers, [report(&new)]);
    }

    #[test]
    fn installed_node_launch_requires_its_own_approval_after_restart() {
        let home = tempfile::tempdir().unwrap();
        let def = crate::providers::builtin().remove(0);
        let defs = std::slice::from_ref(&def);
        let mut v = Versions::default();
        v.record(&def, &def, report(&def), "yesterday");
        v.save(home.path()).unwrap();
        install_adapter(home.path(), &def);
        let node = adapters::resolve(home.path(), defs).remove(0);
        assert_eq!(node.command, "node");
        let mut v = Versions::load(home.path(), defs, None).unwrap();
        assert_eq!(
            v.check_targets(&def, Background),
            std::slice::from_ref(&def)
        );
        assert!(v.snapshot(defs).1.is_none());
        v.record(&def, &node, report(&node), "today");
        v.save(home.path()).unwrap();
        let v = Versions::load(home.path(), defs, None).unwrap();
        assert!(v.check_targets(&def, Background).is_empty());
        let (launches, matrix) = v.snapshot(defs);
        assert_eq!(launches, std::slice::from_ref(&node));
        assert_eq!(matrix.unwrap().providers, [report(&node)]);
    }

    #[test]
    fn one_sync_rechecks_the_installed_active_launch_then_verifies_the_new_target() {
        for action in [Sync, Background] {
            let home = tempfile::tempdir().unwrap();
            let old = crate::providers::builtin().remove(0);
            let new = at(&old, "9.9.9");
            let defs = std::slice::from_ref(&new);
            let mut v = Versions::default();
            v.record(&old, &old, report(&old), "yesterday");
            install_adapter(home.path(), &old);
            v.revalidate(home.path(), defs);

            let mut checked = Vec::new();
            for target in v.check_targets(&new, action) {
                let launch =
                    adapters::resolve(home.path(), std::slice::from_ref(&target)).remove(0);
                assert!(v.record(&target, &launch, report(&launch), "today"));
                checked.push(target);
            }
            assert_eq!(checked, [old.clone(), new.clone()]);
            assert_eq!(v.view(&new).state, VersionState::Verified);
            assert_eq!(v.active_launch(&new), old);
            assert_eq!(v.snapshot(defs).0[0].command, "node");
            assert!(v.check_targets(&new, action).is_empty());
        }
    }

    #[test]
    fn installation_rechecks_the_pinned_version_and_invalidates_unmatched_candidates() {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let defs = std::slice::from_ref(&new);
        let mut v = Versions::default();
        v.record(&old, &old, report(&old), "yesterday");
        v.record(&new, &new, report(&new), "yesterday");
        v.change(&new, Pin).unwrap();
        install_adapter(home.path(), &old);
        install_adapter(home.path(), &new);

        assert_eq!(v.snapshot(defs).0, std::slice::from_ref(&old));
        v.revalidate(home.path(), defs);
        assert!(v.snapshot(defs).1.is_none());
        assert_eq!(v.check_targets(&new, Sync), std::slice::from_ref(&old));
        let node = adapters::resolve(home.path(), std::slice::from_ref(&old)).remove(0);
        v.record(&old, &node, report(&old), "today");
        assert!(v.snapshot(defs).1.is_none());
        v.record(&old, &node, report(&node), "today");
        assert!(v.view(&new).pinned);
        assert_eq!(v.snapshot(defs).0, [node]);
        v.change(&new, Unpin).unwrap();
        assert!(v.change(&new, Activate).is_err());
        assert_eq!(v.check_targets(&new, Sync), [new]);
    }

    #[test]
    fn failed_active_probe_preserves_a_verified_upgrade_across_restart() {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let mut v = Versions::default();
        v.record(&old, &old, report(&old), "yesterday");
        v.record(&new, &new, report(&new), "today");
        let mut failed = report(&old);
        failed.gate_mode = None;
        v.record(&old, &old, failed, "today");
        v.save(home.path()).unwrap();
        let mut v = Versions::load(home.path(), std::slice::from_ref(&new), None).unwrap();
        assert_eq!(v.view(&new).state, VersionState::Verified);
        assert!(v.view(&new).active.is_none());
        assert_eq!(v.view(&old).state, VersionState::Failed);
        v.change(&new, Activate).unwrap();
        assert_eq!(v.active_launch(&new), new);
        assert!(v.change(&new, Rollback).is_err());
    }

    #[test]
    fn ambiguous_arguments_cannot_import_approval() {
        let home = tempfile::tempdir().unwrap();
        let mut original = crate::providers::builtin().remove(0);
        original.args.push("a b".into());
        let mut changed = original.clone();
        changed.args.pop();
        changed.args.extend(["a".into(), "b".into()]);
        assert_eq!(report(&original).command, report(&changed).command);
        let defs = std::slice::from_ref(&changed);
        let matrix = probe::with_report(None, report(&original), defs);
        let v = Versions::load(home.path(), defs, Some(matrix)).unwrap();
        assert_eq!(
            v.check_targets(&changed, Background),
            std::slice::from_ref(&changed)
        );
    }

    #[test]
    fn npm_ranges_cannot_be_pinned_or_restored() {
        let def = at(&crate::providers::builtin().remove(0), "1.2");
        let mut v = Versions::default();
        v.record(&def, &def, report(&def), "today");
        assert!(!v.view(&def).can_pin);
        assert!(v.change(&def, Pin).is_err());
        assert!(v.change(&def, Rollback).is_err());
    }

    #[test]
    fn missing_identity_and_changed_environment_require_a_new_probe() {
        let home = tempfile::tempdir().unwrap();
        let def = crate::providers::builtin().remove(0);
        let mut other = def.clone();
        other.env.insert("PROFILE".into(), "other".into());
        let mut legacy = report(&def);
        legacy.launch_id = None;
        for r in [legacy, report(&other)] {
            let defs = std::slice::from_ref(&def);
            let m = probe::with_report(None, r, defs);
            let v = Versions::load(home.path(), defs, Some(m)).unwrap();
            assert_eq!(
                v.check_targets(&def, Background),
                std::slice::from_ref(&def)
            );
        }
    }

    #[test]
    fn migration_requires_an_exact_identity_and_survives_an_interrupted_update() {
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
        assert_eq!(
            v.check_targets(&new, Background),
            std::slice::from_ref(&new)
        );
    }

    #[test]
    fn changed_configuration_and_missing_gate_never_inherit_approval() {
        let mut def = crate::providers::builtin().remove(1);
        let mut v = Versions::default();
        v.record(&def, &def, report(&def), "today");
        def.env.insert("PROFILE".into(), "another".into());
        assert!(v.snapshot(std::slice::from_ref(&def)).1.is_none());
        let mut failed = report(&def);
        failed.gate_mode = None;
        v.record(&def, &def, failed, "today");
        assert!(v.view(&def).active.is_none());
        assert!(!serde_json::to_string(&v).unwrap().contains("another"));
    }
}
