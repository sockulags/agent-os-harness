//! Delegated ACP tasks run with role-specific permissions and tagged events.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use harness_acp::schema as acp;
use harness_acp::{AgentConnection, Gate, GateDecision, GateFuture, GateRequest};
use harness_contracts::{
    CapabilityMatrix, ConflictThread, Decision, GraphNode, ModelOption, ProviderDefinition, Role,
    RoleAssignment, RunState, Settings, TaskLink, ThreadEvent, WorkerState, WorkerStatus,
};
use regex::{Regex, RegexBuilder};
use serde_json::{Value, json};
use tokio::sync::{Notify, mpsc};

/// Spec 63: a model the main agent asks for in `delegate`, over the role's.
#[derive(Debug, Default, Clone)]
pub struct Pick {
    pub provider: Option<String>,
    pub model: Option<String>,
}

use options::restricted_models;
mod selection;
pub(crate) use selection::Selection;

use crate::mcp::{self, McpServer, ToolFuture, ToolHandler, ToolOutcome};
use crate::run_gate::{Asker, command_of, evidence_dir, gate_event, paths_of, real};
use crate::worktree::{self, Worktree};

/// Writes one event to the thread's ledger, tagged with the worker when there is one.
pub type WorkerRecorder = Arc<dyn Fn(Option<&str>, ThreadEvent) + Send + Sync>;

const NEVER: &str = "Workers never merge, deploy, delete data, force-push, push, open a pull request, write to a tracker, or message anyone. Your parent decides those. Say in your report what you wanted to do and why.";
const NO_QUESTIONS: &str = "Never show a person a question. Make any choice you can undo, then say what you chose and why. Stop and report to your parent for product behavior, a public interface, a new dependency, or a system outside this repository.";

type WorkerPlan = dyn Fn(Role) -> Result<Option<u64>, &'static str> + Send + Sync;

const REPLACED_PLAN: &str =
    "The plan for this task was replaced. Delegate a new task under the current plan.";

mod context;
pub use context::WorkerContext;

type GroupCheck = dyn Fn(&str) -> Result<Option<GraphNode>, String> + Send + Sync;

mod accept;
mod call;
mod capacity;
mod catalog;
mod checkout;
mod delegate;
mod finish;
mod quota;

struct Entry {
    slot: Option<capacity::Slot>,
    status: WorkerStatus,
    live: Option<(Arc<AgentConnection>, acp::SessionId)>,
    /// The worker's agent process from its start to its end, for the resources page.
    process: Option<Arc<AgentConnection>>,
    stop_asked: Arc<AtomicBool>,
    stop_signal: Arc<Notify>,
    worktree: Option<Worktree>,
    accepted: bool,
    delivery: Delivery,
    /// Spec 71: what it was asked, so the user can run it again on another model.
    task: Task,
    /// Spec 71: the user's words for the worker, and what wakes its turn to take them.
    messages: Vec<String>,
    message_signal: Arc<Notify>,
    /// Spec 71: the report when the user stopped it to run the task again.
    stop_note: Option<String>,
}

#[derive(Clone)]
struct Task {
    aside: bool,
    plan_revision: Option<u64>,
    role: Role,
    brief: String,
    title: Option<String>,
    group: Option<TaskGroup>,
}

#[derive(Clone)]
pub(crate) struct TaskGroup {
    name: String,
    definition: Option<TaskLink>,
}

mod groups;
mod restart;
mod results;
mod routing;
mod run;
mod skip;
use results::Delivery;

struct WorkerProviders {
    providers: Vec<ProviderDefinition>,
    probe: Option<CapabilityMatrix>,
}

struct Inner {
    hub: Option<crate::run_gate::RunHub>,
    quota_hold: std::sync::OnceLock<Box<dyn Fn(u8) + Send + Sync>>,
    reserve: std::sync::atomic::AtomicU8,
    context: WorkerContext,
    catalog: Mutex<WorkerProviders>,
    /// Spec 52: replaced when the settings change; read at each `delegate`.
    settings: Mutex<Settings>,
    overrides: Mutex<BTreeMap<String, String>>,
    earlier_routes: Mutex<Vec<(Role, String)>>,
    admission: tokio::sync::Mutex<()>,
    table: Mutex<BTreeMap<String, Entry>>,
    undo: Mutex<Option<(String, worktree::AcceptedEdit)>>,
    changed: Notify,
    next: AtomicU64,
}

/// One thread's workers. Clones share them.
#[derive(Clone)]
pub struct Workers(Arc<Inner>);

impl Workers {
    pub fn new(context: WorkerContext) -> Self {
        Self::with_hub(context, None)
    }

    pub(crate) fn with_hub(
        mut context: WorkerContext,
        hub: Option<crate::run_gate::RunHub>,
    ) -> Self {
        Self(Arc::new(Inner {
            hub,
            quota_hold: Default::default(),
            reserve: Default::default(),
            settings: Mutex::new(context.settings.clone()),
            overrides: Mutex::default(),
            earlier_routes: Mutex::default(),
            catalog: Mutex::new(WorkerProviders {
                providers: std::mem::take(&mut context.providers),
                probe: context.probe.take(),
            }),
            context,
            admission: tokio::sync::Mutex::new(()),
            table: Mutex::default(),
            undo: Mutex::default(),
            changed: Notify::new(),
            next: AtomicU64::new(1),
        }))
    }

    /// The thread's settings as they are now.
    pub fn settings(&self) -> Settings {
        self.0
            .settings
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// Spec 52: workers started from now on use these settings.
    pub fn set_settings(&self, settings: Settings) {
        *self
            .0
            .settings
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = settings;
        self.0.changed.notify_waiters();
    }

    /// Starts worker ids after the `count` workers a reopened thread already had.
    pub fn skip_ids(&self, count: u64) {
        self.0.next.store(count + 1, Ordering::SeqCst);
    }

    fn table(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, Entry>> {
        self.0
            .table
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Forgets finished workers when a new run opens, so the reviewer rule looks at this run.
    pub fn new_run(&self) {
        self.0
            .undo
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        self.0
            .earlier_routes
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
        self.table().retain(|_, entry| {
            entry.delivery = Delivery::Untracked;
            !entry.status.state.finished()
        });
    }

    pub(crate) async fn review_result(&self, id: &str) -> Option<WorkerStatus> {
        loop {
            let changed = self.0.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            let status = self.table().get(id)?.status.clone();
            if status.role != Role::Reviewer {
                return None;
            }
            if status.state.finished() {
                return Some(status);
            }
            changed.await;
        }
    }

    /// Spec 32: the workers' states, once all have finished or `workers.waitSeconds` passed.
    pub async fn wait(&self, ids: &[String]) -> Vec<Result<WorkerStatus, String>> {
        let limit = Duration::from_secs(self.settings().workers.wait_seconds);
        self.wait_until(ids, limit, |statuses| {
            statuses
                .iter()
                .all(|status| !matches!(status, Ok(status) if !status.state.finished()))
        })
        .await
    }

    /// The workers' states once `done` holds for them, or when `limit` has passed.
    pub async fn wait_until(
        &self,
        ids: &[String],
        limit: Duration,
        done: impl Fn(&[Result<WorkerStatus, String>]) -> bool,
    ) -> Vec<Result<WorkerStatus, String>> {
        let deadline = tokio::time::Instant::now() + limit;
        loop {
            let changed = self.0.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            let statuses = self.statuses(ids);
            if done(&statuses) || tokio::time::timeout_at(deadline, changed).await.is_err() {
                return self.statuses(ids);
            }
        }
    }

    pub fn statuses(&self, ids: &[String]) -> Vec<Result<WorkerStatus, String>> {
        let table = self.table();
        ids.iter()
            .map(|id| {
                table
                    .get(id)
                    .map(|entry| entry.status.clone())
                    .ok_or_else(|| format!("no worker `{id}` in this run"))
            })
            .collect()
    }

    pub fn conflict_checkouts(
        &self,
        state: RunState,
        thread: ConflictThread,
    ) -> Vec<(PathBuf, RunState, ConflictThread)> {
        let mut checkouts = vec![(self.0.context.project.clone(), state, thread.clone())];
        for (worker, entry) in self.table().iter() {
            if !entry.status.state.finished()
                && let Some(tree) = &entry.worktree
            {
                checkouts.push((
                    tree.path.clone(),
                    RunState {
                        base_commit: Some(tree.base.clone()),
                        ..RunState::default()
                    },
                    ConflictThread {
                        id: thread.id.clone(),
                        title: format!("{} · {worker}", thread.title),
                    },
                ));
            }
        }
        checkouts
    }

    /// Every worker of the run, for the view and for `harness.json`.
    pub fn all(&self) -> Vec<WorkerStatus> {
        self.table()
            .values()
            .map(|entry| entry.status.clone())
            .collect()
    }

    pub async fn stop_all(&self) -> Result<(), String> {
        let ids = self
            .all()
            .into_iter()
            .filter(|status| !status.state.finished())
            .map(|status| status.id)
            .collect::<Vec<_>>();
        for id in &ids {
            self.stop(id)?;
        }
        if self
            .wait(&ids)
            .await
            .iter()
            .any(|result| matches!(result, Ok(status) if !status.state.finished()))
        {
            return Err(
                "Workers are still stopping. Wait for them to finish before editing.".into(),
            );
        }
        Ok(())
    }

    /// Spec 56: the workers whose process runs now: id, role, provider and process id.
    pub fn processes(&self) -> Vec<(String, Role, String, u32)> {
        self.table()
            .iter()
            .filter_map(|(id, entry)| {
                let agent = entry.process.as_ref()?;
                Some((
                    id.clone(),
                    entry.status.role,
                    entry.status.provider.clone(),
                    agent.pid()?,
                ))
            })
            .collect()
    }

    /// Spec 71: the user's words for a worker. A running worker's turn stops and goes on with
    /// them; a queued one reads them after its brief.
    pub fn message(&self, id: &str, text: &str) -> Result<(), String> {
        let text = text.trim();
        if text.is_empty() {
            return Err("the message is empty".into());
        }
        let mut table = self.table();
        let entry = table
            .get_mut(id)
            .ok_or_else(|| format!("no worker `{id}` in this run"))?;
        if entry.status.state.finished() {
            return Err(format!(
                "{id} has finished; run its task again to give it new words"
            ));
        }
        entry.messages.push(text.to_owned());
        if entry.status.state == WorkerState::Running {
            entry.message_signal.notify_one();
        }
        Ok(())
    }

    /// Cancels the worker's turn; it then stops and reads as stopped.
    pub fn stop(&self, id: &str) -> Result<(), String> {
        self.stop_or_finished(id).map(|_| ())
    }

    pub(crate) fn stop_or_finished(&self, id: &str) -> Result<WorkerState, String> {
        let mut table = self.table();
        let entry = table
            .get_mut(id)
            .ok_or_else(|| format!("no worker `{id}` in this run"))?;
        if !entry.status.state.finished() {
            entry.stop_asked.store(true, Ordering::Release);
            entry.stop_signal.notify_one();
        }
        Ok(entry.status.state)
    }
}

type Tagged = Arc<dyn Fn(ThreadEvent) + Send + Sync>;

mod brief;
use brief::worker_prompt;
mod aside;

mod options;
pub use options::select_options;
pub(crate) use options::{choose_option, confirm_model};
mod reserve;

mod transcript;
use transcript::Transcript;

mod gate;
use gate::WorkerGate;

mod tools;
use tools::WorkerTools;

#[cfg(test)]
mod tests;
