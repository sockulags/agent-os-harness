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
