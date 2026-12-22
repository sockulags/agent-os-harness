//! An agent can go on after its prompt is answered: a command it left running finishes and
//! wakes it. What it does then reaches the thread as it happens, not with the next message.
use super::*;
use crate::session::stream::{Sink, Stream, ends_turn};
use std::collections::BTreeSet;

type Events = mpsc::UnboundedReceiver<AgentEvent>;

/// An answer without an end marker counts as finished after this long without an update.
const QUIET: Duration = Duration::from_secs(5);

struct Activity {
    last_event: Instant,
    /// Tool calls that started between turns and still run.
    tools: BTreeSet<String>,
}

pub(in crate::session) struct Background {
    resume: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<(Events, Vec<AgentEvent>, Stream)>,
    activity: Arc<Mutex<Activity>>,
}

struct Watch {
    deps: SessionDeps,
    thread: Arc<Mutex<Thread>>,
    hub: RunHub,
    helpers: Helpers,
    provider: String,
    cwd: PathBuf,
    stream: Stream,
    activity: Arc<Mutex<Activity>>,
    /// The agent has started a turn of its own that has not ended.
    open: bool,
    /// Updates that need the session itself, in order, for the next turn.
    deferred: Vec<AgentEvent>,
}

impl Watch {
    fn write(&mut self, write: impl FnOnce(&mut Stream, &Sink) -> Result<(), SessionError>) {
        let sink = Sink {
            deps: &self.deps,
            thread: &self.thread,
            hub: &self.hub,
            helpers: &self.helpers,
            provider: &self.provider,
            cwd: &self.cwd,
        };
        if let Err(error) = write(&mut self.stream, &sink) {
            crate::log::note(format!("Could not save what the agent wrote: {error}"));
        }
    }

    fn take(&mut self, event: AgentEvent) {
        let update = event.notification.update.clone();
        if matches!(
            update,
            acp::SessionUpdate::CurrentModeUpdate(_) | acp::SessionUpdate::ConfigOptionUpdate(_)
        ) {
            self.deferred.push(event);
            return;
        }
        self.follow(&update);
        let terminal = match &update {
            acp::SessionUpdate::ToolCallUpdate(call) if call.tool_call_id.0.starts_with(TURN) => {
                call_status(call)
            }
            _ => None,
        };
        let ended = ends_turn(&update) || terminal.is_some();
        match self.helpers.late_update(&update, &self.cwd) {
            Some(update) => self.write(|_, sink| sink.record(update)),
            None => self.write(|stream, sink| stream.take(sink, update)),
        }
        if ended {
            self.end_as(terminal.as_deref().unwrap_or("completed"));
        }
    }

    fn follow(&mut self, update: &acp::SessionUpdate) {
        let mut activity = lock(&self.activity);
        activity.last_event = Instant::now();
        let active = |status: &str| SubagentStatus::from_acp(status).active();
        match update {
            acp::SessionUpdate::AgentMessageChunk(_) | acp::SessionUpdate::AgentThoughtChunk(_) => {
                self.open = true;
            }
            acp::SessionUpdate::ToolCall(call) => {
                self.open = true;
                if active(&plain(&call.status)) {
                    activity.tools.insert(call.tool_call_id.0.to_string());
                }
            }
            acp::SessionUpdate::ToolCallUpdate(update) => {
                if let Some(status) = &update.fields.status
                    && !active(&plain(status))
                {
                    activity.tools.remove(update.tool_call_id.0.as_ref());
                }
            }
            _ => {}
        }
    }

    /// The answer is complete although nothing said so.
    fn may_settle(&self) -> bool {
        self.stream.answering() && lock(&self.activity).tools.is_empty()
    }

    fn end(&mut self) {
        self.end_as("completed");
    }

    fn end_as(&mut self, status: &str) {
        lock(&self.activity).tools.clear();
        self.write(|stream, sink| stream.flush(sink));
        if std::mem::take(&mut self.open) {
            self.write(|_, sink| {
                if status == "failed" {
                    return sink.record(ThreadEvent::Error {
                        message: "The agent could not finish its answer to a background command."
                            .into(),
                    });
                }
                sink.record(ThreadEvent::TurnEnded {
                    stop_reason: if status == "stopped" {
                        "cancelled"
                    } else {
                        "end_turn"
                    }
                    .into(),
                })
            });
        }
    }

    async fn run(
        mut self,
        mut events: Events,
        mut signal: oneshot::Receiver<()>,
    ) -> (Events, Vec<AgentEvent>, Stream) {
        loop {
            tokio::select! {
                biased;
                _ = &mut signal => {
                    while let Ok(event) = events.try_recv() {
                        self.take(event);
                    }
                    if lock(&self.helpers.0).halted {
                        self.end_as("stopped");
                        self.helpers.stop(&self.hub);
                    }
                    break;
                }
                next = events.recv() => match next {
                    Some(event) => self.take(event),
                    None => {
                        if lock(&self.helpers.0).halted {
                            self.end_as("stopped");
                            self.helpers.stop(&self.hub);
                        } else {
                            self.write(|stream,sink| stream.flush(sink));
                            self.helpers.agent_gone(&self.hub);
                        }
                        break;
                    }
                },
                () = tokio::time::sleep(QUIET), if self.may_settle() => self.end(),
            }
        }
        self.write(|stream, sink| stream.flush(sink));
        lock(&self.activity).tools.clear();
        (events, self.deferred, self.stream)
    }
}

impl Background {
    /// Something the agent started between turns still runs.
    pub(in crate::session) fn working(&self) -> bool {
        !lock(&self.activity).tools.is_empty()
    }

    pub(in crate::session) fn last_event(&self) -> Instant {
        lock(&self.activity).last_event
    }

    async fn finish(self) -> Result<(Events, Vec<AgentEvent>, Stream), SessionError> {
        let _ = self.resume.send(());
        self.task
            .await
            .map_err(|error| SessionError::Gate(format!("Cannot recover provider events: {error}")))
    }
}

impl ThreadSession {
    pub(in crate::session) fn watch_background(&mut self) {
        let Some(events) = self.events.take() else {
            return;
        };
        lock(&self.helpers.0).halted = false;
        let activity = Arc::new(Mutex::new(Activity {
            last_event: Instant::now(),
            tools: BTreeSet::new(),
        }));
        let watch = Watch {
            deps: self.deps.clone(),
            thread: Arc::clone(&self.thread),
            hub: self.hub.clone(),
            helpers: self.helpers.clone(),
            provider: self.provider.id.clone(),
            cwd: self.cwd.clone(),
            stream: self.stream.between_turns(),
            activity: Arc::clone(&activity),
            open: false,
            deferred: Vec::new(),
        };
        let (resume, signal) = oneshot::channel();
        self.background = Some(Background {
            resume,
            task: tokio::spawn(watch.run(events, signal)),
            activity,
        });
    }

    /// Takes the stream back. Everything the agent has sent so far is in the ledger after this.
    pub(in crate::session) async fn reclaim_events(&mut self) -> Result<(), SessionError> {
        if let Some(background) = self.background.take() {
            let (events, deferred, stream) = background.finish().await?;
            self.events = Some(events);
            self.stream = stream;
            for event in deferred {
                self.take(event)?;
            }
        }
        // A failed turn is not watched, so its last updates are still waiting.
        while let Some(event) = self.events.as_mut().and_then(|e| e.try_recv().ok()) {
            self.take(event)?;
        }
        self.flush()?;
        // A new prompt can win the race with the desktop wake. Retire only the
        // disconnected process, never the replacement started by that prompt.
        if self.canceller().unattended() {
            self.attend().await?;
        }
        Ok(())
    }

    pub(in crate::session) async fn stop_background(&mut self) {
        if let Some(background) = self.background.take() {
            let _ = background.finish().await;
        }
        self.helpers.stop(&self.hub);
    }
}
