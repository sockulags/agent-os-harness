use super::*;

impl Workers {
    /// Spec 36: removes finished builders' worktrees when the run ends, unless they are kept.
    pub fn run_ended(&self) {
        if self.settings().workers.keep_worktrees {
            return;
        }
        let trees: Vec<Worktree> = self
            .table()
            .values_mut()
            .filter(|entry| {
                entry.accepted
                    || (entry.status.state == WorkerState::Done && entry.status.files.is_empty())
            })
            .filter(|entry| entry.status.state.finished())
            .filter_map(|entry| entry.worktree.take())
            .collect();
        for tree in trees {
            if let Err(reason) = tree.remove(&self.0.context.project) {
                (self.0.context.record)(
                    None,
                    ThreadEvent::Error {
                        message: format!("could not remove {}: {reason}", tree.path.display()),
                    },
                );
            }
        }
    }
}

fn target(text: &str) -> Option<String> {
    let line = text.trim().trim_end_matches(['.', '!']).to_lowercase();
    let name = ["skippa ", "hoppa över ", "skip ", "drop task "]
        .into_iter()
        .find_map(|prefix| line.strip_prefix(prefix))?
        .trim();
    if name.is_empty()
        || name.contains(['?', '\n', '\r', '"', '“', '”', '\u{0060}'])
        || name.starts_with("inte ")
        || name.starts_with("not ")
    {
        return None;
    }
    Some(name.to_string())
}

impl Workers {
    /// Only direct user input reaches this path, never a worker's report or an issue.
    pub fn set_aside(&self, message: &str) -> Vec<String> {
        let Some(name) = target(message) else {
            return Vec::new();
        };
        let mut table = self.table();
        let mut selected = Vec::new();
        let mut group_only = true;
        for (id, entry) in table.iter() {
            if entry.accepted
                || entry.stop_asked.load(Ordering::Acquire)
                || (entry.status.state.finished()
                    && (entry.status.state != WorkerState::Done || entry.worktree.is_none()))
            {
                continue;
            }
            let group = entry
                .task
                .group
                .as_ref()
                .is_some_and(|g| g.name.to_lowercase() == name);
            if group
                || *id == name
                || entry
                    .task
                    .title
                    .as_ref()
                    .is_some_and(|title| title.trim().to_lowercase() == name)
            {
                group_only &= group;
                selected.push(id.clone());
            }
        }
        if selected.len() > 1 && !group_only {
            return Vec::new();
        }
        let mut finished = vec![];
        for id in &selected {
            let Some(entry) = table.get_mut(id) else {
                continue;
            };
            let mut note = "Set aside by user. Continue independent tasks.".to_string();
            if let Some(tree) = &entry.worktree {
                note.push_str(&format!(" Changes kept in {}.", tree.path.display()));
            }
            entry.stop_asked.store(true, Ordering::Release);
            if entry.status.state.finished() {
                entry.status.state = WorkerState::Stopped;
                entry.status.report = Some(note.clone());
                finished.push(ThreadEvent::WorkerFinished {
                    worker: id.clone(),
                    state: WorkerState::Stopped,
                    report: note,
                    files: entry.status.files.clone(),
                });
            } else {
                entry.stop_note = Some(note);
                entry.stop_signal.notify_one();
            }
        }
        drop(table);
        for event in finished {
            (self.0.context.record)(None, event);
        }
        self.0.changed.notify_waiters();
        selected
    }
}
