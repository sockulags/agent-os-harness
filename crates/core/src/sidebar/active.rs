use super::*;

pub(super) fn active_workers(entries: &[LedgerEntry]) -> Vec<ActiveWorker> {
    let mut active = std::collections::BTreeMap::new();
    for entry in entries {
        match &entry.event {
            ThreadEvent::WorkerQueued {
                worker,
                provider,
                title,
                ..
            } => {
                active.insert(
                    worker,
                    ActiveWorker {
                        id: worker.clone(),
                        title: title.clone(),
                        provider: provider.clone(),
                        model: None,
                        state: WorkerState::Queued,
                    },
                );
            }
            ThreadEvent::WorkerStarted {
                worker,
                provider,
                model,
                ..
            } => {
                let title = active.remove(worker).and_then(|row| row.title);
                active.insert(
                    worker,
                    ActiveWorker {
                        id: worker.clone(),
                        title,
                        provider: provider.clone(),
                        model: model.clone(),
                        state: WorkerState::Running,
                    },
                );
            }
            ThreadEvent::WorkerFinished { worker, .. } => {
                active.remove(worker);
            }
            _ => {}
        }
    }
    active.into_values().collect()
}
