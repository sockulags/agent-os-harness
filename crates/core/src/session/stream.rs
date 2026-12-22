use super::*;
use harness_acp::tasks::{TASK, TURN};

impl ThreadSession {
    pub(super) fn flush(&mut self) -> Result<(), SessionError> {
        // Cleared before the ledger grows, so the refreshed view never shows the words twice.
        *lock_words(&self.words) = None;
        self.words_sent = None;
        if let Some(pending) = self.pending.take() {
            if pending.thought {
                return self.record(ThreadEvent::AgentThought { text: pending.text });
            }
            let groups = crate::media::find(&pending.text, &self.cwd, &self.deps.settings.media);
            self.record(ThreadEvent::AgentMessage { text: pending.text })?;
            if !groups.is_empty() {
                self.record(ThreadEvent::Media { groups })?;
            }
        }
        Ok(())
    }

    /// Spec 68: an image block the agent sent is saved and shown under its message.
    fn agent_image(&mut self, image: &acp::ImageContent) -> Result<(), SessionError> {
        self.flush()?;
        let saved = STANDARD
            .decode(&image.data)
            .map_err(|error| error.to_string())
            .and_then(|bytes| {
                let name = format!("image.{}", crate::media::extension_for(&image.mime_type));
                crate::media::save(
                    &self.deps.home,
                    &name,
                    &bytes,
                    self.deps.settings.media.attachment_max_mb,
                )
                .map_err(|error| error.to_string())
            });
        match saved {
            Ok(file) => self.record(ThreadEvent::Media {
                groups: vec![MediaGroup {
                    folder: None,
                    files: vec![file],
                    total: 1,
                }],
            }),
            Err(message) => self.record(ThreadEvent::Error {
                message: format!("the agent's image could not be shown: {message}"),
            }),
        }
    }

    fn chunk(&mut self, thought: bool, text: &str) -> Result<(), SessionError> {
        match &mut self.pending {
            Some(pending) if pending.thought == thought => pending.text.push_str(text),
            _ => {
                self.flush()?;
                self.pending = Some(Pending {
                    thought,
                    text: text.to_owned(),
                });
            }
        }
        self.share_words();
        Ok(())
    }

    /// Spec 69: the words so far go to the view, at most every `threads.liveRefreshMs`.
    fn share_words(&mut self) {
        let Some(pending) = &self.pending else {
            return;
        };
        let words = LiveText {
            thought: pending.thought,
            text: pending.text.clone(),
        };
        *lock_words(&self.words) = Some(words.clone());
        let every = Duration::from_millis(self.deps.settings.threads.live_refresh_ms);
        let due = self.words_sent.is_none_or(|sent| sent.elapsed() >= every);
        if let (true, Some(live)) = (due, &self.deps.live) {
            self.words_sent = Some(Instant::now());
            live(&self.id(), &words);
        }
    }

    /// One streamed update into the ledger. A plan is also the task list the gate waits for.
    pub(super) fn take(&mut self, event: AgentEvent) -> Result<(), SessionError> {
        let entry = match event.notification.update {
            acp::SessionUpdate::CurrentModeUpdate(update)
                if harness_acp::is_antigravity(&self.provider)
                    && !self.matches_mode(&update.current_mode_id.0) =>
            {
                return Err(SessionError::Gate(
                    "Gemini left the verified permission mode.".into(),
                ));
            }
            acp::SessionUpdate::ConfigOptionUpdate(update)
                if lock(&self.thread).meta().session_id.as_deref()
                    == Some(event.notification.session_id.0.as_ref()) =>
            {
                self.observe_model(&update.config_options);
                return Ok(());
            }
            acp::SessionUpdate::AgentMessageChunk(chunk) => {
                if let acp::ContentBlock::Image(image) = &chunk.content {
                    return self.agent_image(image);
                }
                return text_of(&chunk.content).map_or(Ok(()), |text| self.chunk(false, text));
            }
            acp::SessionUpdate::AgentThoughtChunk(chunk) => {
                return text_of(&chunk.content).map_or(Ok(()), |text| self.chunk(true, text));
            }
            acp::SessionUpdate::ToolCall(call) if call.tool_call_id.0.starts_with(TURN) => {
                return self.own_turn_started(&call.tool_call_id.0);
            }
            // The call that started the command is in the thread already.
            acp::SessionUpdate::ToolCall(call) if call.tool_call_id.0.starts_with(TASK) => {
                ThreadEvent::Subagent {
                    id: call.tool_call_id.0.to_string(),
                    title: call.title,
                }
            }
            acp::SessionUpdate::ToolCallUpdate(update)
                if update.tool_call_id.0.starts_with(TURN) =>
            {
                let status = helpers::call_status(&update).unwrap_or_default();
                return self.own_turn_ended(&update.tool_call_id.0, &status);
            }
            acp::SessionUpdate::ToolCall(call) => {
                if starts_subagent(&call) {
                    self.flush()?;
                    self.record(ThreadEvent::Subagent {
                        id: call.tool_call_id.0.to_string(),
                        title: call.title.clone(),
                    })?;
                }
                ThreadEvent::ToolCall {
                    id: call.tool_call_id.0.to_string(),
                    diffs: crate::media::diffs_of(&call.content, Some(&self.cwd)),
                    title: call.title,
                    kind: plain(&call.kind),
                    status: plain(&call.status),
                }
            }
            acp::SessionUpdate::ToolCallUpdate(update) => ThreadEvent::ToolCallUpdate {
                id: update.tool_call_id.0.to_string(),
                status: helpers::call_status(&update),
                diffs: update
                    .fields
                    .content
                    .as_deref()
                    .map(|content| crate::media::diffs_of(content, Some(&self.cwd)))
                    .unwrap_or_default(),
                title: update.fields.title,
            },
            acp::SessionUpdate::Plan(plan) => ThreadEvent::Plan {
                plan_revision: Some(
                    self.hub
                        .plan_progress(plan.entries.iter().map(|entry| plain(&entry.status))),
                ),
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
            },
            acp::SessionUpdate::UsageUpdate(usage) => {
                // A step of a hundredth of the window is enough to move the meter.
                let moved = self.context_sent.is_none_or(|(used, size)| {
                    size != usage.size || used.abs_diff(usage.used) * 100 >= usage.size.max(1)
                });
                if !moved {
                    return Ok(());
                }
                self.context_sent = Some((usage.used, usage.size));
                ThreadEvent::Context {
                    used: usage.used,
                    size: usage.size,
                }
            }
            _ => return Ok(()),
        };
        // Context, plan and tool progress describe ongoing work. They may arrive
        // between two tokens of the same word. Only a new call starts a new item.
        if matches!(entry, ThreadEvent::ToolCall { .. }) {
            self.flush()?;
        }
        self.record(entry)
    }
}

impl ThreadSession {
    // A resumed agent may publish config changes before the first prompt,
    // or between turns. Use the last announced value after setup.
    pub(super) async fn check_ready_events(&mut self) -> Result<(), SessionError> {
        while let Some(event) = self
            .events
            .as_mut()
            .and_then(|events| events.try_recv().ok())
        {
            self.take(event)?;
        }
        if let Some(reason) = self.model_change.take() {
            self.stop_agent().await;
            return Err(SessionError::NotPickable {
                provider: self.provider.id.clone(),
                reason: format!("{reason} No prompt sent."),
            });
        }
        Ok(())
    }
}
