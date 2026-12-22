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
    // Earlier Gemini approvals only challenged the editor, never the terminal.
    if harness_acp::is_antigravity(def) {
        hash.update(b"agy-command-and-editor-v1");
    }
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

    /// Every version a provider runs, waits for or can go back to.
    pub fn kept(&self, def: &ProviderDefinition) -> Vec<ProviderDefinition> {
        let known = self.0.get(&key(def)).into_iter().flat_map(|history| {
            [&history.active, &history.previous, &history.candidate]
                .into_iter()
                .flatten()
        });
        std::iter::once(def.clone())
            .chain(known.map(|checked| at(def, &checked.version)))
            .collect()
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
            if current && h.active.as_ref().is_some_and(|a| a.launch.is_some()) {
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
mod tests;
