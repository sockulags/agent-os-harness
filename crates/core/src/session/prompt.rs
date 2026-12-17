use super::*;
use std::borrow::Cow;

impl ThreadSession {
    pub(super) fn handover_context(
        &self,
        entries: &[LedgerEntry],
        from: &str,
        intro: &str,
    ) -> String {
        let limits = &self.deps.settings.threads;
        handover(
            entries,
            self.hub.plan_revision(),
            from,
            limits.handover_messages as usize,
            limits.handover_chars as usize,
            intro,
        )
    }

    /// A busy session/load can turn a continuation into a new session. Choose the entry
    /// after startup, when we know whether the provider still has the previous context.
    pub(super) fn provider_prompt<'a>(&mut self, text: &'a str) -> Cow<'a, str> {
        let recovered = self.recovery.take();
        let fresh = self.first_prompt.is_some() || recovered.is_some();
        let message = match recovered {
            Some(context) => Cow::Owned(format!("{context}\n\n{text}")),
            None => Cow::Borrowed(text),
        };
        if !fresh {
            return message;
        }
        self.first_prompt = None;
        if !self.deps.legacy_workflow {
            return message;
        }
        // The MCP server serves this session's selected checkout across all ACP providers.
        Cow::Owned(work_invocation(&message))
    }
}

pub(crate) fn work_invocation(message: &str) -> String {
    format!(
        "Use the agent-os `work` skill. First call {SERVER_NAME}.read_playbook({{\"path\":\"SKILL.md\"}}).\n\n{message}"
    )
}
