use super::*;

impl TaskGroup {
    pub(super) fn current(&self, id: &str, node: Option<&GraphNode>) -> bool {
        match (&self.definition, node) {
            (None, None) => true,
            (Some(task), Some(node)) => {
                node.owner.as_deref() == Some(id)
                    && node.waiting.is_empty()
                    && crate::graph::same_task(task, &node.task)
            }
            _ => false,
        }
    }

    pub(super) fn check(&self, id: &str, context: &WorkerContext) -> Result<(), String> {
        let node = (context.check_group)(&self.name)?;
        if self.current(id, node.as_ref()) {
            Ok(())
        } else {
            Err(format!(
                "{id} no longer owns task {}. Refresh the task list.",
                self.name
            ))
        }
    }
}
