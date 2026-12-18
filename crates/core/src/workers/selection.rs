use super::*;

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
