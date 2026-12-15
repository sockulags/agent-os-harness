use super::*;

impl Workers {
    /// Publish launch definitions and their reports together for subsequent worker starts.
    pub fn refresh_providers(&self, deps: &crate::session::SessionDeps) {
        let mut probe = deps.probe.clone();
        if let Some(matrix) = &mut probe {
            matrix.providers.retain(|report| {
                deps.providers.iter().any(|def| {
                    def.id == report.provider
                        && report.launch_id.as_ref() == Some(&crate::versions::launch_id(def))
                })
            });
        }
        *self
            .0
            .catalog
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = WorkerProviders {
            providers: deps.providers.clone(),
            probe,
        };
    }

    pub(super) fn available(
        &self,
        settings: &Settings,
        role: Role,
        id: &str,
    ) -> Result<(ProviderDefinition, harness_contracts::MainAgentChoice), String> {
        crate::settings::check_provider(settings, id)?;
        self.check_separation(settings, role, id, &self.table())?;
        let catalog = self
            .0
            .catalog
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let definition = catalog
            .providers
            .iter()
            .find(|provider| provider.id == id)
            .ok_or_else(|| {
                format!(
                    "roles.{} names the provider `{id}`, which Harness does not know",
                    role.name()
                )
            })?;
        let choice = crate::session::worker_choices(
            catalog.probe.as_ref(),
            std::slice::from_ref(definition),
            &settings.pickers,
        )
        .pop()
        .expect("one provider gives one choice");
        if let Some(reason) = choice.reason {
            return Err(format!("{id} cannot run a worker: {reason}"));
        }
        Ok((definition.clone(), choice))
    }
}
