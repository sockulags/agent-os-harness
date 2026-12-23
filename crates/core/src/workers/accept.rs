//! Brings a builder's changes into the project, and takes them back.
use super::*;

impl Workers {
    /// Spec 32: brings a finished builder's changes into the project's working tree.
    pub(crate) fn accept(&self, id: &str) -> Result<Vec<String>, String> {
        let mut table = self.table();
        let entry = table
            .get_mut(id)
            .ok_or_else(|| format!("no worker `{id}` in this run"))?;
        if entry.status.role != Role::Builder {
            return Err(format!(
                "{id} is a {}, and only a builder's changes can be accepted",
                entry.status.role.name()
            ));
        }
        if entry.status.state != WorkerState::Done {
            return Err(format!("{id} has not finished its task"));
        }
        if entry.accepted {
            return Err(format!("{id}'s changes are in the project already"));
        }
        let tree = entry
            .worktree
            .as_ref()
            .ok_or_else(|| format!("{id}'s worktree is gone"))?;
        let (files, undo) = tree.accept_with_undo(&self.0.context.project)?;
        if !files.is_empty() {
            *self
                .0
                .undo
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) =
                undo.map(|patch| (id.to_owned(), patch));
        }
        entry.accepted = true;
        Ok(files)
    }

    pub fn undoable_builder(&self) -> Option<String> {
        self.0
            .undo
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .map(|(id, _)| id.clone())
    }

    pub fn undo_builder(&self, id: &str) -> Result<(), String> {
        let table = self.table();
        if table.values().any(|entry| !entry.status.state.finished()) {
            return Err("Wait for all workers to stop before undoing an edit.".into());
        }
        let mut undo = self
            .0
            .undo
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let (_, edit) = undo
            .as_ref()
            .filter(|(worker, _)| worker == id)
            .ok_or("This edit is no longer available to undo.")?;
        edit.undo(&self.0.context.project)?;
        *undo = None;
        Ok(())
    }
}
