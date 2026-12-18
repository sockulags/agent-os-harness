//! A provider's own Agent/Task calls can outlive its prompt response.
use super::*;
use harness_contracts::{ActiveWorker, SubagentStatus};

pub(super) type Live = Arc<Mutex<Option<(Arc<AgentConnection>, acp::SessionId)>>>;

/// Stops the running turn from outside the session, such as from the UI's stop button.
#[derive(Clone)]
pub struct Canceller {
    live: Live,
    helpers: Helpers,
    hub: RunHub,
}

impl Canceller {
    /// Spec 56: the main agent's provider and process id while its process runs.
    pub fn process(&self) -> Option<(String, u32)> {
        let live = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let (agent, _) = live.as_ref()?;
        Some((agent.provider().to_owned(), agent.pid()?))
    }

    /// Spec 57: stops the running turn and the agent's process. The next message starts the
    /// agent again and loads its session.
    pub async fn stop_process(&self) {
        self.helpers.stop(&self.hub);
        let live = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        if let Some((agent, session)) = live {
            let _ = agent.cancel(&session);
            agent.stop().await;
        }
    }

    pub fn cancel(&self) {
        self.helpers.stop(&self.hub);
        let live = self
            .live
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some((agent, session)) = live {
            let _ = agent.cancel(&session);
        }
    }
}

/// Only live provider events populate this map. A stale tool call in a restored
/// transcript cannot keep the thread busy or reserve a parallel thread slot.
#[derive(Clone, Default)]
pub(super) struct Helpers(Arc<Mutex<BTreeMap<String, ActiveWorker>>>);

impl Helpers {
    pub(super) fn active(&self) -> bool {
        !lock(&self.0).is_empty()
    }

    pub(super) fn observe(&self, event: &ThreadEvent, provider: &str) {
        match event {
            ThreadEvent::Subagent { id, title } => {
                lock(&self.0).insert(
                    id.clone(),
                    ActiveWorker {
                        id: format!("helper:{id}"),
                        provider: provider.into(),
                        model: None,
                        title: Some(title.clone()),
                        state: WorkerState::Queued,
                    },
                );
            }
            ThreadEvent::ToolCall { id, status, .. }
            | ThreadEvent::ToolCallUpdate {
                id,
                status: Some(status),
                ..
            } => {
                self.update(id, status);
            }
            _ => {}
        }
    }

    fn update(&self, id: &str, status: &str) -> bool {
        let mut live = lock(&self.0);
        let Some(row) = live.get_mut(id) else {
            return false;
        };
        let status = SubagentStatus::from_acp(status);
        if !status.active() {
            live.remove(id);
        } else if status == SubagentStatus::InProgress {
            row.state = WorkerState::Running;
        }
        true
    }

    fn late_update(&self, update: &acp::SessionUpdate, cwd: &Path) -> Option<ThreadEvent> {
        let (id, status, title, content) = match update {
            acp::SessionUpdate::ToolCallUpdate(update) => (
                &update.tool_call_id.0,
                plain(update.fields.status.as_ref()?),
                update.fields.title.as_ref(),
                update.fields.content.as_deref(),
            ),
            acp::SessionUpdate::ToolCall(call) => (
                &call.tool_call_id.0,
                plain(&call.status),
                Some(&call.title),
                Some(call.content.as_slice()),
            ),
            _ => return None,
        };
        self.update(id, &status)
            .then(|| ThreadEvent::ToolCallUpdate {
                id: id.to_string(),
                status: Some(status),
                title: title.cloned(),
                diffs: content
                    .map(|c| crate::media::diffs_of(c, Some(cwd)))
                    .unwrap_or_default(),
            })
    }

    pub(super) fn stop(&self, hub: &RunHub) {
        let live = std::mem::take(&mut *lock(&self.0));
        for id in live.into_keys() {
            hub.record(stopped(id));
        }
    }
}

pub(super) fn stopped(id: String) -> ThreadEvent {
    ThreadEvent::ToolCallUpdate {
        id,
        status: Some("stopped".into()),
        title: None,
        diffs: vec![],
    }
}

impl Canceller {
    pub fn has_helpers(&self) -> bool {
        self.helpers.active()
    }

    pub fn active_helpers(&self) -> Vec<ActiveWorker> {
        lock(&self.helpers.0).values().cloned().collect()
    }
}

type Events = mpsc::UnboundedReceiver<AgentEvent>;
pub(super) struct Background {
    resume: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<(Events, Vec<AgentEvent>)>,
}

impl Background {
    // Listen only until the last helper finishes or the next prompt takes the
    // stream back. Leave unrelated provider events in order for the next turn.
    fn watch(mut events: Events, helpers: Helpers, hub: RunHub, cwd: PathBuf) -> Self {
        let (resume, mut signal) = oneshot::channel();
        let task = tokio::spawn(async move {
            let mut pending = Vec::new();
            while helpers.active() {
                let event = tokio::select! {
                    biased;
                    _ = &mut signal => break,
                    next = events.recv() => match next {
                        Some(event) => event,
                        None => {
                            helpers.stop(&hub);
                            break;
                        }
                    }
                };
                if let Some(update) = helpers.late_update(&event.notification.update, &cwd) {
                    hub.record(update);
                } else {
                    pending.push(event);
                }
            }
            (events, pending)
        });
        Self { resume, task }
    }

    async fn finish(self) -> Result<(Events, Vec<AgentEvent>), SessionError> {
        let _ = self.resume.send(());
        self.task
            .await
            .map_err(|error| SessionError::Gate(format!("Cannot recover provider events: {error}")))
    }
}

impl ThreadSession {
    pub fn canceller(&self) -> Canceller {
        Canceller {
            live: self.live.clone(),
            helpers: self.helpers.clone(),
            hub: self.hub.clone(),
        }
    }

    pub(super) fn watch_helpers(&mut self) {
        if self.helpers.active()
            && let Some(events) = self.events.take()
        {
            self.background = Some(Background::watch(
                events,
                self.helpers.clone(),
                self.hub.clone(),
                self.cwd.clone(),
            ));
        }
    }

    pub(super) async fn reclaim_events(&mut self) -> Result<(), SessionError> {
        if let Some(background) = self.background.take() {
            let (events, pending) = background.finish().await?;
            self.events = Some(events);
            for event in pending {
                self.take(event)?;
            }
        }
        Ok(())
    }

    pub(super) async fn stop_background(&mut self) {
        if let Some(background) = self.background.take() {
            let _ = background.finish().await;
        }
        self.helpers.stop(&self.hub);
    }
}

#[cfg(test)]
mod tests;
