use super::*;

#[derive(Clone)]
pub(super) struct ProviderCatalog {
    pub(super) targets: Vec<ProviderDefinition>,
    pub(super) versions: Versions,
}

impl ProviderCatalog {
    pub(super) fn change_version(
        &mut self,
        home: &std::path::Path,
        provider: Option<&str>,
        action: VersionAction,
        publish: impl FnOnce(&Self) -> Result<(), String>,
    ) -> Result<(), String> {
        let def = self
            .targets
            .iter()
            .find(|def| Some(def.id.as_str()) == provider)
            .ok_or("Select one provider")?;
        let changed = self.versions.revalidate(home, std::slice::from_ref(def));
        let result = self.versions.change(def, action);
        if changed || result.is_ok() {
            publish(self)?;
        }
        result
    }

    pub(super) async fn run_checks<F: Future<Output = ProviderReport>>(
        &mut self,
        home: &std::path::Path,
        provider: Option<&str>,
        action: Option<VersionAction>,
        mut probe: impl FnMut(ProviderDefinition) -> F,
        mut publish: impl FnMut(&Self) -> Result<(), String>,
    ) -> Result<(), String> {
        if action == Some(VersionAction::Sync) {
            self.reload(home, provider)?;
            publish(self)?;
        }
        let selected = match provider {
            Some(id) => std::slice::from_ref(
                self.targets
                    .iter()
                    .find(|def| def.id == id)
                    .ok_or("Unknown provider")?,
            ),
            None => self.targets.as_slice(),
        };
        for def in selected {
            // An adapter can change while Harness is open or another provider is checked.
            let changed = self.versions.revalidate(home, std::slice::from_ref(def));
            let targets = match action {
                Some(action) => self.versions.check_targets(def, action),
                None => vec![self.versions.active_launch(def)],
            };
            if changed && targets.is_empty() {
                publish(self)?;
            }
            for checked in targets {
                let launch =
                    harness_core::adapters::resolve(home, std::slice::from_ref(&checked)).remove(0);
                let report = probe(launch.clone()).await;
                let passed =
                    self.versions
                        .record(&checked, &launch, report, &harness_core::matrix::today());
                publish(self)?;
                if !passed && action != Some(VersionAction::Sync) {
                    break;
                }
            }
        }
        Ok(())
    }

    pub(super) fn reload(
        &mut self,
        home: &std::path::Path,
        provider: Option<&str>,
    ) -> Result<(), String> {
        let fresh = read_providers(home)?;
        if let Some(id) = provider {
            let target = self
                .targets
                .iter_mut()
                .find(|def| def.id == id)
                .ok_or("Unknown provider")?;
            *target = fresh
                .into_iter()
                .find(|def| def.id == id)
                .ok_or("Provider removed. Sync all to refresh the list.")?;
            self.versions.revalidate(home, std::slice::from_ref(target));
        } else {
            self.targets = fresh;
            self.versions.revalidate(home, &self.targets);
        }
        Ok(())
    }
}

pub(super) fn read_providers(home: &std::path::Path) -> Result<Vec<ProviderDefinition>, String> {
    let file = home.join("providers.json");
    let overrides = match std::fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str(&text)
            .map_err(|error| format!("{} is not a provider list: {error}", file.display()))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(format!("could not read {}: {error}", file.display())),
    };
    Ok(providers::merge(overrides))
}

pub(super) fn read_probe() -> Option<CapabilityMatrix> {
    crate::read_matrix(&paths::latest_probe()?).ok().flatten()
}

impl Threads {
    fn publish(
        &self,
        app: &AppHandle,
        catalog: &ProviderCatalog,
        home: &std::path::Path,
    ) -> Result<(), String> {
        catalog.versions.save(home)?;
        self.install_catalog(catalog);
        let _ = app.emit("provider-versions-changed", ());
        Ok(())
    }

    pub(super) fn install_catalog(&self, catalog: &ProviderCatalog) {
        let (providers, probe) = catalog.versions.snapshot(&catalog.targets);
        {
            let mut deps = self
                .deps
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            deps.providers = providers;
            deps.probe = probe;
            for controls in self.all() {
                controls.workers.refresh_providers(&deps);
            }
        }
        *self
            .catalog
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = catalog.clone();
    }
}

/// The account usage last read per provider. Answers at once and starts no process.
#[tauri::command]
pub fn provider_usage() -> Vec<harness_contracts::ProviderUsage> {
    harness_acp::account::cached()
}

/// Reads one provider's account usage now. The provider is asked for its limits, not sent a prompt.
#[tauri::command]
pub async fn refresh_provider_usage(
    threads: Shared<'_>,
    provider: String,
) -> Result<harness_contracts::ProviderUsage, String> {
    let definition = threads
        .catalog
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .targets
        .iter()
        .find(|def| def.id == provider)
        .cloned()
        .ok_or_else(|| format!("Unknown provider {provider}."))?;
    Ok(harness_acp::account::refresh(&definition, std::time::Duration::from_secs(30)).await)
}

/// What Harness's own turns used since the user's day began and in the last seven days.
#[tauri::command(async)]
pub fn token_use(
    threads: Shared<'_>,
    today: u64,
    week: u64,
) -> Result<harness_contracts::TokenSummary, String> {
    harness_core::tokens::summary(&threads.deps().home, today, week)
}

impl Threads {
    pub(super) async fn update_versions(
        &self,
        app: &AppHandle,
        provider: Option<String>,
        action: Option<VersionAction>,
    ) -> Result<Option<CapabilityMatrix>, String> {
        let _guard = if action == Some(VersionAction::Background) {
            // Installation can finish during a probe. Recheck the latest catalog when it finishes.
            self.probing.lock().await
        } else {
            self.probing
                .try_lock()
                .map_err(|_| "a probe is already running")?
        };
        let deps = self.deps();
        let mut catalog = self
            .catalog
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some(action) = action
            && !matches!(action, VersionAction::Sync | VersionAction::Background)
        {
            catalog.change_version(&deps.home, provider.as_deref(), action, |state| {
                self.publish(app, state, &deps.home)
            })?;
        } else {
            let log = |line: &str| {
                let _ = app.emit(PROBE_PROGRESS, line.to_owned());
            };
            let deps = &deps;
            catalog
                .run_checks(
                    &deps.home,
                    provider.as_deref(),
                    action,
                    |launch| async move {
                        probe::probe_provider(&launch, &deps.settings.probe, &deps.mcp, &log).await
                    },
                    |catalog| self.publish(app, catalog, &deps.home),
                )
                .await?;
        }
        Ok(self.deps().probe)
    }
}

#[tauri::command]
pub fn provider_versions(threads: Shared<'_>) -> Vec<ProviderVersion> {
    let catalog = threads
        .catalog
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    catalog
        .targets
        .iter()
        .map(|def| catalog.versions.view(def))
        .collect()
}

#[tauri::command]
pub fn probe_matrix(threads: Shared<'_>) -> Option<CapabilityMatrix> {
    threads
        .deps
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .probe
        .clone()
}

#[tauri::command]
pub async fn sync_providers(
    app: AppHandle,
    threads: Shared<'_>,
    provider: Option<String>,
    action: VersionAction,
) -> Result<Option<CapabilityMatrix>, String> {
    threads.update_versions(&app, provider, Some(action)).await
}

#[tauri::command]
pub async fn run_probe(
    app: AppHandle,
    threads: Shared<'_>,
    provider: Option<String>,
) -> Result<CapabilityMatrix, String> {
    threads
        .update_versions(&app, provider, None)
        .await?
        .ok_or_else(|| "No providers to check".into())
}
