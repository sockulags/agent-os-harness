use crate::ledger::ThreadStore;
use harness_contracts::{LedgerEntry, ModelRecommendation, Role, ThreadEvent, WorkerState};
use std::collections::HashMap;

#[derive(Default)]
pub struct History {
    outcomes: HashMap<(Role, String, String), (u32, u32)>,
}

impl History {
    pub fn load(store: &ThreadStore, project: &str) -> Result<Self, String> {
        let mut history = Self::default();
        for thread in store.list().map_err(|e| e.to_string())? {
            if thread.project.as_deref() == Some(project) {
                history.observe(&store.entries(&thread.id).map_err(|e| e.to_string())?);
            }
        }
        Ok(history)
    }

    fn observe(&mut self, entries: &[LedgerEntry]) {
        let mut active = HashMap::new();
        for entry in entries {
            match &entry.event {
                ThreadEvent::WorkerStarted {
                    worker,
                    role,
                    provider,
                    model: Some(model),
                    ..
                } if !model.is_empty() => {
                    active.insert(worker, (*role, provider.clone(), model.clone()));
                }
                ThreadEvent::WorkerFinished { worker, state, .. } => {
                    if let Some(key) = active.remove(worker)
                        && matches!(state, WorkerState::Done | WorkerState::Failed)
                    {
                        let (done, total) = self.outcomes.entry(key).or_default();
                        *total = total.saturating_add(1);
                        if *state == WorkerState::Done {
                            *done = done.saturating_add(1);
                        }
                    }
                }
                _ => {}
            }
        }
    }

    pub fn recommend(
        &self,
        role: Role,
        provider: &str,
        models: &[&str],
        minimum: u32,
    ) -> Option<ModelRecommendation> {
        if minimum == 0 {
            return None;
        }
        let mut eligible = self
            .outcomes
            .iter()
            .filter(|((r, p, m), (_, n))| {
                *r == role && p == provider && models.contains(&m.as_str()) && *n >= minimum
            })
            .map(|((_, _, name), &(done, total))| (name, done, total))
            .collect::<Vec<_>>();
        let rate = |a: u32, b: u32| u64::from(a) * u64::from(b);
        eligible.sort_by(|a, b| {
            rate(b.1, a.2)
                .cmp(&rate(a.1, b.2))
                .then_with(|| a.0.cmp(b.0))
        });
        let [best, second, ..] = eligible.as_slice() else {
            return None;
        };
        if rate(best.1, second.2) == rate(second.1, best.2) {
            return None;
        }
        Some(ModelRecommendation {
            model: best.0.clone(),
            completed: best.1,
            attempts: best.2,
            alternative: second.0.clone(),
            other_completed: second.1,
            other_attempts: second.2,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_comparable_eligible_models_with_enough_outcomes_are_ranked() {
        let mut history = History::default();
        let entry = |event| LedgerEntry {
            seq: 0,
            at: String::new(),
            worker: None,
            event,
        };
        let pair = |model: &str, state| {
            [
                entry(ThreadEvent::WorkerStarted {
                    worker: "w".into(),
                    role: Role::Builder,
                    provider: "local".into(),
                    model: Some(model.into()),
                    model_set: true,
                }),
                entry(ThreadEvent::WorkerFinished {
                    worker: "w".into(),
                    state,
                    report: String::new(),
                    files: vec![],
                }),
            ]
        };
        let choices = ["a", "b"];
        let pick = |history: &History| history.recommend(Role::Builder, "local", &choices, 2);
        for model in choices {
            history.observe(&pair(model, WorkerState::Done));
        }
        history.observe(&pair("a", WorkerState::Stopped));
        history.observe(&pair("b", WorkerState::Failed));
        assert!(pick(&history).is_none());
        history.observe(&pair("a", WorkerState::Done));
        let best = pick(&history).unwrap();
        assert_eq!(
            (best.model.as_str(), best.completed, best.attempts),
            ("a", 2, 2)
        );
        assert!(
            history
                .recommend(Role::Reader, "local", &choices, 2)
                .is_none()
        );
        assert!(
            history
                .recommend(Role::Builder, "other", &choices, 2)
                .is_none()
        );
        assert!(
            history
                .recommend(Role::Builder, "local", &["b"], 2)
                .is_none()
        );
        history.observe(&pair("a", WorkerState::Failed));
        history.observe(&pair("a", WorkerState::Failed));
        assert!(pick(&history).is_none());
    }
}
