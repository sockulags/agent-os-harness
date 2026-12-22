use super::*;

impl Workers {
    fn main_level(&self) -> std::sync::MutexGuard<'_, Option<String>> {
        self.0
            .context
            .main_level
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn set_main_level(&self, level: Option<String>) {
        *self.main_level() = level;
    }

    /// Spec 63: a worker on the main agent's provider runs at the thread's level. Another
    /// provider names its levels its own way, so a worker there keeps that provider's default.
    pub(super) fn level_on(&self, choice: &harness_contracts::MainAgentChoice) -> Option<String> {
        if choice.provider != self.0.context.main_provider {
            return None;
        }
        self.main_level()
            .clone()
            .or_else(|| choice.reasoning.clone())
    }
}

#[derive(Clone)]
pub(crate) enum Selection {
    Task(Pick),
    Aside,
    Retry {
        previous_id: String,
        plan_revision: Option<u64>,
        previous_provider: String,
        previous_model: Option<String>,
        model: Option<String>,
    },
}

impl Selection {
    pub(super) fn retry(
        previous: &WorkerStatus,
        model: Option<String>,
        plan_revision: Option<u64>,
    ) -> Self {
        Self::Retry {
            previous_id: previous.id.clone(),
            plan_revision,
            previous_provider: previous.provider.clone(),
            previous_model: previous.ran_on.clone().or_else(|| previous.model.clone()),
            model,
        }
    }

    pub(super) fn explicit_model(&self) -> bool {
        match self {
            Self::Task(pick) => pick.model.is_some(),
            Self::Aside => false,
            Self::Retry { model, .. } => model.is_some(),
        }
    }
}
