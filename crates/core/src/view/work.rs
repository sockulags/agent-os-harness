use super::*;

/// A worker's row while the ledger is read.
pub(super) struct Worker {
    pub(super) row: WorkerRow,
    pub(super) fold: Fold,
}

impl Worker {
    pub(super) fn new(id: String, role: Role, provider: String) -> Self {
        Self {
            row: WorkerRow {
                can_restart: false,
                previous_attempt: None,
                restart_provider: None,
                restart_models: Vec::new(),
                routing_reason: None,
                id,
                role,
                provider,
                title: None,
                group: None,
                model: None,
                model_set: false,
                state: WorkerState::Queued,
                report: None,
                files: Vec::new(),
                items: Vec::new(),
                now: None,
                input_tokens: 0,
                output_tokens: 0,
            },
            fold: Fold::default(),
        }
    }
}

/// Finds a worker's row, adding one when the ledger names a worker it never queued.
pub(super) fn worker<'a>(workers: &'a mut Vec<Worker>, id: &str) -> &'a mut Worker {
    let index = match workers.iter().rposition(|known| known.row.id == id) {
        Some(index) => index,
        None => {
            workers.push(Worker::new(id.to_owned(), Role::Builder, String::new()));
            workers.len() - 1
        }
    };
    &mut workers[index]
}
