//! Which provider and model a role runs on, and why.
use super::*;

impl Workers {
    pub(crate) fn restore_routes(&self, entries: &[harness_contracts::LedgerEntry]) {
        let mut earlier = self
            .0
            .earlier_routes
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut seen = BTreeSet::new();
        for entry in entries.iter().rev() {
            match &entry.event {
                ThreadEvent::RunEnded { .. } => break,
                ThreadEvent::WorkerStarted {
                    worker,
                    role,
                    provider,
                    ..
                }
                | ThreadEvent::WorkerQueued {
                    worker,
                    role,
                    provider,
                    ..
                } if matches!(role, Role::Builder | Role::Reviewer) && seen.insert(worker) => {
                    let route = (*role, provider.clone());
                    if !earlier.contains(&route) {
                        earlier.push(route);
                    }
                }
                _ => {}
            }
        }
    }

    pub fn overrides(&self) -> BTreeMap<String, String> {
        self.0
            .overrides
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub fn override_provider(&self, role: &str, provider: Option<String>) -> Result<(), String> {
        let role = Role::from_name(role).ok_or_else(|| format!("Unknown worker role: {role}"))?;
        if let Some(id) = &provider {
            let settings = self.effective_settings()?;
            self.available(&settings, role, id)?;
            self.set_settings(settings);
        }
        let mut overrides = self
            .0
            .overrides
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(id) = provider {
            overrides.insert(role.name().into(), id);
        } else {
            overrides.remove(role.name());
        }
        Ok(())
    }

    pub fn route(&self, role: Role) -> Result<(RoleAssignment, String), String> {
        self.route_with_settings(role, &self.settings())
    }

    pub fn route_with_settings(
        &self,
        role: Role,
        settings: &Settings,
    ) -> Result<(RoleAssignment, String), String> {
        let (assignment, reason, ..) =
            self.resolve(settings, role, Selection::Task(Pick::default()))?;
        Ok((assignment, reason))
    }

    pub(super) fn check_separation(
        &self,
        settings: &Settings,
        role: Role,
        id: &str,
        table: &BTreeMap<String, Entry>,
    ) -> Result<(), String> {
        if !settings.roles.reviewer_other_provider {
            return Ok(());
        }
        let (opposite, action) = match role {
            Role::Reviewer => (Role::Builder, "built"),
            Role::Builder => (Role::Reviewer, "reviewed"),
            _ => return Ok(()),
        };
        if table
            .values()
            .any(|entry| entry.status.role == opposite && entry.status.provider == id)
            || self
                .0
                .earlier_routes
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .iter()
                .any(|(other, provider)| *other == opposite && provider == id)
        {
            return Err(format!(
                "a {} may not run on {id}, which {action} in this run. Choose another provider (roles.reviewerOtherProvider).",
                role.name()
            ));
        }
        Ok(())
    }
    pub(super) fn resolve(
        &self,
        settings: &Settings,
        role: Role,
        selection: Selection,
    ) -> Result<
        (
            RoleAssignment,
            String,
            ProviderDefinition,
            harness_contracts::MainAgentChoice,
        ),
        String,
    > {
        let mut assignment =
            crate::settings::role_assignment(settings, role, &self.0.context.main_provider);
        let manual = self.overrides().remove(role.name());
        let explicit = selection.explicit_model();
        let retry = matches!(selection, Selection::Retry { .. });
        let pick = match selection {
            Selection::Task(pick) => pick,
            Selection::Aside => Pick::default(),
            Selection::Retry {
                previous_provider,
                previous_model,
                model,
                ..
            } => {
                if manual.as_ref().is_some_and(|id| id != &previous_provider) {
                    Pick {
                        provider: None,
                        model,
                    }
                } else {
                    Pick {
                        provider: Some(previous_provider),
                        model: model.or(previous_model),
                    }
                }
            }
        };
        if let (Some(manual), Some(requested)) = (&manual, &pick.provider)
            && manual != requested
        {
            return Err(format!(
                "This thread assigns {} to {manual}. Omit the provider or request {manual}.",
                role.name()
            ));
        }
        let pinned = manual.is_some() || pick.provider.is_some();
        let source = if manual.is_some() {
            "Thread override"
        } else if pick.provider.is_some() {
            "Task request"
        } else if settings
            .roles
            .get(role)
            .is_some_and(|r| r.provider.is_some())
        {
            "Role setting"
        } else {
            "Main agent's provider"
        };
        if let Some(id) = manual.or(pick.provider)
            && id != assignment.provider
        {
            assignment.provider = id;
            assignment.model = None;
        }
        if pick.model.is_some() {
            assignment.model = pick.model;
        }
        let mut reason = format!("{source}: {}", assignment.provider);
        let (definition, choice) = match self.available(settings, role, &assignment.provider) {
            Ok(route) => route,
            Err(error) if !pinned && assignment.model.is_none() => {
                let allowed = settings
                    .roles
                    .allowed_providers
                    .as_deref()
                    .unwrap_or_default();
                let route = allowed
                    .iter()
                    .filter(|id| **id != assignment.provider)
                    .find_map(|id| self.available(settings, role, id).ok())
                    .ok_or_else(|| {
                        format!("{error} No available alternative in roles.allowedProviders.")
                    })?;
                reason = format!("{} was next in the allowed list. {error}", route.0.id);
                assignment.provider.clone_from(&route.0.id);
                route
            }
            Err(error) => return Err(error),
        };
        let kept_only = restricted_models(settings, &assignment.provider);
        if let Some(model) = &mut assignment.model
            && (explicit || kept_only)
        {
            let offered = choice.models.iter().find(|m| m.id == *model).or_else(|| {
                choice
                    .models
                    .iter()
                    .find(|m| !retry && m.name.eq_ignore_ascii_case(model))
            });
            if let Some(offered) = offered {
                model.clone_from(&offered.id);
            } else if kept_only {
                let kept: Vec<&str> = choice.models.iter().map(|m| m.id.as_str()).collect();
                return Err(format!(
                    "{} is not a model the user keeps for {}; use one of {}",
                    model,
                    assignment.provider,
                    kept.join(", ")
                ));
            } else {
                return Err(format!(
                    "Model {model} is not available on {}. No prompt sent.",
                    assignment.provider
                ));
            }
        }
        assignment.thought_level = self.level_on(&choice);
        Ok((assignment, reason, definition, choice))
    }
}
