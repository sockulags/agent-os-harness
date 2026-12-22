use super::*;

impl Threads {
    pub(super) fn publish(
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
