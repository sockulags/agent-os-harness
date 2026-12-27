use super::unsaved::Unsaved;
use super::*;
use harness_acp::tasks::{TASK, TURN};

/// Text chunks of one kind, joined until something else arrives.
struct Pending {
    thought: bool,
    text: String,
}

/// What the main agent is writing, on its way into the ledger.
#[derive(Default)]
pub(super) struct Stream {
    pending: Option<Pending>,
    /// Spec 69: `pending` as the view sees it, and when it was last sent out or will be.
    pub(super) words: LiveSlot,
    words_sent: Option<Instant>,
    /// First possible ledger sequence of the words awaiting a save, or zero when idle.
    saving: Arc<AtomicU64>,
    /// Spec 71: the context use last written to the ledger.
    pub(super) context_sent: Option<(u64, u64)>,
}

/// Where the stream is written. A turn and the watch between turns use the same one.
pub(super) struct Sink<'a> {
    pub(super) deps: &'a SessionDeps,
    pub(super) thread: &'a Mutex<Thread>,
    pub(super) hub: &'a RunHub,
    pub(super) helpers: &'a Helpers,
    pub(super) provider: &'a str,
    pub(super) cwd: &'a Path,
}

impl Sink<'_> {
    fn id(&self) -> String {
        lock(self.thread).meta().id.clone()
    }

    fn unsaved(&self) -> Unsaved {
        Unsaved::of(&self.deps.home, &self.id())
    }

    pub(super) fn record(&self, event: ThreadEvent) -> Result<(), SessionError> {
        self.helpers.observe(&event, self.provider);
        self.hub.observe_delivery(&event);
        lock(self.thread).append(event)?;
        if let Some(notify) = &self.deps.notify {
            notify(&self.id());
        }
        Ok(())
    }
}

/// The agent closed a turn: only its result carries the cost so far.
pub(super) fn ends_turn(update: &acp::SessionUpdate) -> bool {
    matches!(update, acp::SessionUpdate::UsageUpdate(usage) if usage.cost.is_some())
}

impl Stream {
    /// A stream for the time between turns, shown in the same place.
    pub(super) fn between_turns(&self) -> Self {
        Self {
            words: Arc::clone(&self.words),
            saving: Arc::clone(&self.saving),
            context_sent: self.context_sent,
            ..Self::default()
        }
    }

    /// The agent has written words that are not a thought.
    pub(super) fn answering(&self) -> bool {
        self.pending
            .as_ref()
            .is_some_and(|pending| !pending.thought)
    }

    pub(super) fn flush(&mut self, sink: &Sink) -> Result<(), SessionError> {
        // Cleared before the ledger grows, so the refreshed view never shows the words twice.
        *lock_words(&self.words) = None;
        self.words_sent = None;
        if let Some(pending) = self.pending.take() {
            if pending.thought {
                sink.record(ThreadEvent::AgentThought { text: pending.text })?;
                sink.unsaved().clear();
                return Ok(());
            }
            let groups = crate::media::find(&pending.text, sink.cwd, &sink.deps.settings.media);
            sink.record(ThreadEvent::AgentMessage { text: pending.text })?;
            sink.unsaved().clear();
            if !groups.is_empty() {
                sink.record(ThreadEvent::Media { groups })?;
            }
        }
        Ok(())
    }

    /// Spec 68: an image block the agent sent is saved and shown under its message.
    fn agent_image(&mut self, sink: &Sink, image: &acp::ImageContent) -> Result<(), SessionError> {
        self.flush(sink)?;
        let saved = STANDARD
            .decode(&image.data)
            .map_err(|error| error.to_string())
            .and_then(|bytes| {
                let name = format!("image.{}", crate::media::extension_for(&image.mime_type));
                crate::media::save(
                    &sink.deps.home,
                    &name,
                    &bytes,
                    sink.deps.settings.media.attachment_max_mb,
                )
                .map_err(|error| error.to_string())
            });
        match saved {
            Ok(file) => sink.record(ThreadEvent::Media {
                groups: vec![MediaGroup {
                    folder: None,
                    files: vec![file],
                    total: 1,
                }],
            }),
            Err(message) => sink.record(ThreadEvent::Error {
                message: format!("the agent's image could not be shown: {message}"),
            }),
        }
    }

    fn chunk(&mut self, sink: &Sink, thought: bool, text: &str) -> Result<(), SessionError> {
        match &mut self.pending {
            Some(pending) if pending.thought == thought => pending.text.push_str(text),
            _ => {
                self.flush(sink)?;
                self.pending = Some(Pending {
                    thought,
                    text: text.to_owned(),
                });
            }
        }
        self.share_words(sink);
        Ok(())
    }

    /// Spec 69: the words so far go to the view, at most every `threads.liveRefreshMs`. Words
    /// that come sooner go out when that time is up, also when the agent writes nothing more.
    fn share_words(&mut self, sink: &Sink) {
        let Some(pending) = &self.pending else {
            return;
        };
        let words = LiveText {
            thought: pending.thought,
            text: pending.text.clone(),
        };
        let (unsaved, next_seq) = {
            let thread = lock(sink.thread);
            (
                Unsaved::of(&sink.deps.home, &thread.meta().id),
                thread.next_seq(),
            )
        };
        unsaved.save_soon(
            Arc::clone(&self.words),
            Arc::clone(&self.saving),
            &words,
            next_seq,
        );
        let Some(live) = &sink.deps.live else {
            return;
        };
        let now = Instant::now();
        let every = Duration::from_millis(sink.deps.settings.threads.live_refresh_ms);
        match self.words_sent.map(|sent| sent + every) {
            Some(due) if due > now => {
                // A time ahead of now means a send is already waiting.
                if self.words_sent.is_some_and(|sent| sent > now) {
                    return;
                }
                self.words_sent = Some(due);
                let (live, slot, id) = (Arc::clone(live), Arc::clone(&self.words), sink.id());
                tokio::spawn(async move {
                    tokio::time::sleep_until(due.into()).await;
                    // Held while sending, so the words cannot follow the message they became.
                    let words = lock_words(&slot);
                    if let Some(words) = words.as_ref() {
                        live(&id, words);
                    }
                });
            }
            _ => {
                self.words_sent = Some(now);
                live(&sink.id(), &words);
            }
        }
    }

    /// One streamed update into the ledger. A plan is also the task list the gate waits for.
    pub(super) fn take(
        &mut self,
        sink: &Sink,
        update: acp::SessionUpdate,
    ) -> Result<(), SessionError> {
        let ended = ends_turn(&update);
        let entry = match update {
            acp::SessionUpdate::AgentMessageChunk(chunk) => {
                if let acp::ContentBlock::Image(image) = &chunk.content {
                    return self.agent_image(sink, image);
                }
                return text_of(&chunk.content)
                    .map_or(Ok(()), |text| self.chunk(sink, false, text));
            }
            acp::SessionUpdate::AgentThoughtChunk(chunk) => {
                return text_of(&chunk.content).map_or(Ok(()), |text| self.chunk(sink, true, text));
            }
            acp::SessionUpdate::ToolCall(call) if call.tool_call_id.0.starts_with(TURN) => {
                self.flush(sink)?;
                sink.helpers.add(
                    &call.tool_call_id.0,
                    "Continuing after background work",
                    sink.provider,
                );
                return Ok(());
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
                self.flush(sink)?;
                sink.helpers.update(&update.tool_call_id.0, &status);
                return Ok(());
            }
            acp::SessionUpdate::ToolCall(call) => {
                if starts_subagent(&call) {
                    self.flush(sink)?;
                    sink.record(ThreadEvent::Subagent {
                        id: call.tool_call_id.0.to_string(),
                        title: call.title.clone(),
                    })?;
                }
                ThreadEvent::ToolCall {
                    id: call.tool_call_id.0.to_string(),
                    diffs: crate::media::diffs_of(&call.content, Some(sink.cwd)),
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
                    .map(|content| crate::media::diffs_of(content, Some(sink.cwd)))
                    .unwrap_or_default(),
                title: update.fields.title,
            },
            acp::SessionUpdate::Plan(plan) => ThreadEvent::Plan {
                plan_revision: Some(
                    sink.hub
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
                    return if ended { self.flush(sink) } else { Ok(()) };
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
            self.flush(sink)?;
        }
        sink.record(entry)?;
        // The next words belong to another turn. Flushed after the usage, since the view
        // joins an answer that a progress update split.
        if ended { self.flush(sink) } else { Ok(()) }
    }
}

impl ThreadSession {
    pub(super) fn sink(&self) -> Sink<'_> {
        Sink {
            deps: &self.deps,
            thread: &self.thread,
            hub: &self.hub,
            helpers: &self.helpers,
            provider: &self.provider.id,
            cwd: &self.cwd,
        }
    }

    pub(super) fn flush(&mut self) -> Result<(), SessionError> {
        let mut stream = std::mem::take(&mut self.stream);
        let result = stream.flush(&self.sink());
        self.stream = stream;
        result
    }

    /// One streamed update, during a turn or taken back from the time before it.
    pub(super) fn take(&mut self, event: AgentEvent) -> Result<(), SessionError> {
        match event.notification.update {
            acp::SessionUpdate::CurrentModeUpdate(update)
                if harness_acp::is_antigravity(&self.provider)
                    && !self.matches_mode(&update.current_mode_id.0) =>
            {
                Err(SessionError::Gate(
                    "Gemini left the verified permission mode.".into(),
                ))
            }
            acp::SessionUpdate::ConfigOptionUpdate(update)
                if lock(&self.thread).meta().session_id.as_deref()
                    == Some(event.notification.session_id.0.as_ref()) =>
            {
                self.observe_model(&update.config_options);
                Ok(())
            }
            update => {
                let mut stream = std::mem::take(&mut self.stream);
                let result = stream.take(&self.sink(), update);
                self.stream = stream;
                result
            }
        }
    }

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
