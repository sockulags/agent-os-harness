use super::*;

/// The worker's streamed updates, joined into messages for the ledger. The last message is the
/// report.
pub(super) struct Transcript {
    record: Tagged,
    text: String,
    thought: bool,
    last: String,
}

impl Transcript {
    pub(super) fn new(record: Tagged) -> Self {
        Self {
            record,
            text: String::new(),
            thought: false,
            last: String::new(),
        }
    }

    pub(super) fn flush(&mut self) {
        if self.text.is_empty() {
            return;
        }
        let text = std::mem::take(&mut self.text);
        if self.thought {
            (self.record)(ThreadEvent::AgentThought { text });
        } else {
            self.last = text.clone();
            (self.record)(ThreadEvent::AgentMessage { text });
        }
    }

    pub(super) fn chunk(&mut self, thought: bool, text: &str) {
        if thought != self.thought {
            self.flush();
            self.thought = thought;
        }
        self.text.push_str(text);
    }

    pub(super) fn take(&mut self, update: acp::SessionUpdate) {
        let text_of = |block: &acp::ContentBlock| match block {
            acp::ContentBlock::Text(text) => Some(text.text.clone()),
            _ => None,
        };
        match update {
            acp::SessionUpdate::AgentMessageChunk(chunk) => {
                if let Some(text) = text_of(&chunk.content) {
                    self.chunk(false, &text);
                }
            }
            acp::SessionUpdate::AgentThoughtChunk(chunk) => {
                if let Some(text) = text_of(&chunk.content) {
                    self.chunk(true, &text);
                }
            }
            acp::SessionUpdate::ToolCall(call) => {
                self.flush();
                (self.record)(ThreadEvent::ToolCall {
                    id: call.tool_call_id.0.to_string(),
                    diffs: crate::media::diffs_of(&call.content, None),
                    title: call.title,
                    kind: plain(&call.kind),
                    status: plain(&call.status),
                });
            }
            acp::SessionUpdate::ToolCallUpdate(update) => {
                self.flush();
                (self.record)(ThreadEvent::ToolCallUpdate {
                    id: update.tool_call_id.0.to_string(),
                    status: update.fields.status.as_ref().map(plain),
                    diffs: update
                        .fields
                        .content
                        .as_deref()
                        .map(|content| crate::media::diffs_of(content, None))
                        .unwrap_or_default(),
                    title: update.fields.title,
                });
            }
            acp::SessionUpdate::Plan(plan) => {
                self.flush();
                (self.record)(ThreadEvent::Plan {
                    plan_revision: None,
                    statuses: plan
                        .entries
                        .iter()
                        .map(|entry| plain(&entry.status))
                        .collect(),
                    entries: plan
                        .entries
                        .into_iter()
                        .map(|entry| entry.content)
                        .collect(),
                });
            }
            _ => {}
        }
    }

    pub(super) fn last_message(&mut self) -> String {
        self.flush();
        std::mem::take(&mut self.last)
    }
}

/// An enum's wire name, such as `edit` for a tool kind.
fn plain<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default()
}
