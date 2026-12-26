use super::ThreadItem;

/// Spec 70: the first line of a worker's latest message, when it is between steps.
pub(super) fn latest_words(items: &[ThreadItem]) -> Option<String> {
    items.iter().rev().find_map(|item| match item {
        ThreadItem::Agent { text, .. } => text
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .map(|line| line.chars().take(120).collect()),
        _ => None,
    })
}

/// Spec 69: the step an unfinished turn is on, as the "working" line names it.
pub(super) fn current_step(items: &[ThreadItem]) -> Option<String> {
    let ThreadItem::Activity { steps, .. } = items.last()? else {
        return None;
    };
    match steps.last()? {
        ThreadItem::Tool { title, .. } if !title.is_empty() => Some(title.clone()),
        ThreadItem::Tool { kind, .. } => Some(kind.clone()),
        ThreadItem::HarnessTool { tool, .. } => Some(tool.replace('_', " ")),
        ThreadItem::Thought { .. } => Some("thinking".to_owned()),
        _ => None,
    }
}

impl super::Fold {
    /// The agent has answered them by now, and their calls stay in the thread.
    pub(super) fn drop_finished_tasks(&mut self) {
        self.subagents
            .retain(|row| row.status.active() || !row.id.starts_with(harness_acp::tasks::TASK));
    }

    pub(super) fn helper_status(&mut self, id: &str, status: Option<&str>) {
        if let Some(status) = status
            && let Some(helper) = self.subagents.iter_mut().rev().find(|h| h.id == id)
        {
            helper.status = super::SubagentStatus::from_acp(status);
        }
    }
}
