//! Workers: ACP sessions the main agent starts through `delegate`, one task each.
//!
//! A worker runs on the provider its role maps to, gets the beta's `worker.md` and its role's
//! file before the brief, and works under the worker gate: what `worker.md` forbids is refused
//! without a card, and only a verifier may change files, under the evidence folder. Its events go
//! to the thread's ledger tagged with its id. `delegate` returns at once; `wait_workers` waits a
//! bounded time so no provider's tool call timeout cuts it off.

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

#[derive(Clone)]
pub(crate) enum Selection {
    Task(Pick),
    Retry {
        plan_revision: Option<u64>,
        previous_provider: String,
        previous_model: Option<String>,
        model: Option<String>,
    },
}

fn restricted_models(settings: &Settings, provider: &str) -> bool {
    settings
        .pickers
        .get(provider)
        .is_some_and(|picker| !picker.models.is_empty())
}

impl Selection {
    fn retry(previous: &WorkerStatus, model: Option<String>, plan_revision: Option<u64>) -> Self {
        Self::Retry {
            plan_revision,
            previous_provider: previous.provider.clone(),
            previous_model: previous.ran_on.clone().or_else(|| previous.model.clone()),
            model,
        }
    }

    fn explicit_model(&self) -> bool {
        match self {
            Self::Task(pick) => pick.model.is_some(),
            Self::Retry { model, .. } => model.is_some(),
        }
    }
}

use crate::mcp::{self, McpServer, ToolFuture, ToolHandler, ToolOutcome};
use crate::run_gate::{Asker, EVIDENCE, command_of, gate_event, real};
use crate::worktree::{self, Worktree};

/// Writes one event to the thread's ledger, tagged with the worker when there is one.
pub type WorkerRecorder = Arc<dyn Fn(Option<&str>, ThreadEvent) + Send + Sync>;

const NEVER: &str = "Workers never merge, deploy, delete data, force-push, push, open a pull request, write to a tracker, or message anyone. Your parent decides those. Say in your report what you wanted to do and why.";
const NO_QUESTIONS: &str = "Never show a person a question. Make any choice you can undo, then say what you chose and why. Stop and report to your parent for product behavior, a public interface, a new dependency, or a system outside this repository.";

type WorkerPlan = dyn Fn(Role) -> Result<Option<u64>, &'static str> + Send + Sync;

const REPLACED_PLAN: &str =
    "The plan for this task was replaced. Delegate a new task under the current plan.";

/// What every worker of one thread shares.
#[derive(Clone)]
pub struct WorkerContext {
    pub global_settings: PathBuf,
    pub providers: Vec<ProviderDefinition>,
    pub probe: Option<CapabilityMatrix>,
    /// The thread's settings, with the project's file laid over the global ones.
    pub settings: Settings,
    /// The main agent's provider: roles without their own run there.
    pub main_provider: String,
    /// The thread's project folder; workers other than builders work in it.
    pub project: PathBuf,
    /// The beta's `skills/work/` folder.
    pub work_skill: PathBuf,
    /// Where this thread's builders get their worktrees.
    pub worktrees: PathBuf,
    pub mcp: Arc<McpServer>,
    pub record: WorkerRecorder,
    pub worker_plan: Arc<WorkerPlan>,
    pub check_group: Arc<GroupCheck>,
    /// Puts a worker's question to Lucas on a card in the thread; none in tests.
    pub asker: Option<Arc<dyn Asker>>,
}

type GroupCheck = dyn Fn(&str) -> Result<Option<GraphNode>, String> + Send + Sync;

struct Entry {
    admitted: bool,
    permit: Option<crate::queue::Permit>,
    status: WorkerStatus,
    live: Option<(Arc<AgentConnection>, acp::SessionId)>,
    /// The worker's agent process from its start to its end, for the resources page.
    process: Option<Arc<AgentConnection>>,
    stop_asked: Arc<AtomicBool>,
    stop_signal: Arc<Notify>,
    worktree: Option<Worktree>,
    accepted: bool,
    /// Spec 71: what it was asked, so Lucas can run it again on another model.
    task: Task,
    /// Spec 71: Lucas's words for the worker, and what wakes its turn to take them.
    messages: Vec<String>,
    message_signal: Arc<Notify>,
    /// Spec 71: the report when Lucas stopped it to run the task again.
    stop_note: Option<String>,
}

#[derive(Clone)]
struct Task {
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

impl TaskGroup {
    pub(crate) fn label(name: String) -> Self {
        Self {
            name,
            definition: None,
        }
    }

    fn current(&self, id: &str, node: Option<&GraphNode>) -> bool {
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

    fn check(&self, id: &str, context: &WorkerContext) -> Result<(), String> {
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

struct Inner {
    context: WorkerContext,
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
        Self(Arc::new(Inner {
            settings: Mutex::new(context.settings.clone()),
            overrides: Mutex::default(),
            earlier_routes: Mutex::default(),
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

    pub(crate) fn restore_routes(&self, entries: &[harness_contracts::LedgerEntry]) {
        let mut earlier = self
            .0
            .earlier_routes
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut seen = BTreeSet::new();
        for entry in entries.iter().rev() {
            match &entry.event {
                ThreadEvent::RunEnded { .. } => break,
                ThreadEvent::WorkerStarted {
                    worker,
                    role,
                    provider,
                    ..
                }
                | ThreadEvent::WorkerQueued {
                    worker,
                    role,
                    provider,
                    ..
                } if matches!(role, Role::Builder | Role::Reviewer) && seen.insert(worker) => {
                    let route = (*role, provider.clone());
                    if !earlier.contains(&route) {
                        earlier.push(route);
                    }
                }
                _ => {}
            }
        }
    }

    pub fn overrides(&self) -> BTreeMap<String, String> {
        self.0
            .overrides
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub fn override_provider(&self, role: &str, provider: Option<String>) -> Result<(), String> {
        let role = Role::from_name(role).ok_or_else(|| format!("Unknown worker role: {role}"))?;
        if let Some(id) = &provider {
            let settings = self.effective_settings()?;
            self.available(&settings, role, id)?;
            self.set_settings(settings);
        }
        let mut overrides = self
            .0
            .overrides
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(id) = provider {
            overrides.insert(role.name().into(), id);
        } else {
            overrides.remove(role.name());
        }
        Ok(())
    }

    pub fn route(&self, role: Role) -> Result<(RoleAssignment, String), String> {
        self.route_with_settings(role, &self.settings())
    }

    pub fn route_with_settings(
        &self,
        role: Role,
        settings: &Settings,
    ) -> Result<(RoleAssignment, String), String> {
        let (assignment, reason, ..) =
            self.resolve(settings, role, Selection::Task(Pick::default()))?;
        Ok((assignment, reason))
    }

    fn check_separation(
        &self,
        settings: &Settings,
        role: Role,
        id: &str,
        table: &BTreeMap<String, Entry>,
    ) -> Result<(), String> {
        if !settings.roles.reviewer_other_provider {
            return Ok(());
        }
        let (opposite, action) = match role {
            Role::Reviewer => (Role::Builder, "built"),
            Role::Builder => (Role::Reviewer, "reviewed"),
            _ => return Ok(()),
        };
        if table
            .values()
            .any(|entry| entry.status.role == opposite && entry.status.provider == id)
            || self
                .0
                .earlier_routes
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .iter()
                .any(|(other, provider)| *other == opposite && provider == id)
        {
            return Err(format!(
                "a {} may not run on {id}, which {action} in this run. Choose another provider (roles.reviewerOtherProvider).",
                role.name()
            ));
        }
        Ok(())
    }
    fn available(
        &self,
        settings: &Settings,
        role: Role,
        id: &str,
    ) -> Result<(ProviderDefinition, harness_contracts::MainAgentChoice), String> {
        crate::settings::check_provider(settings, id)?;
        self.check_separation(settings, role, id, &self.table())?;
        let context = &self.0.context;
        let definition = context
            .providers
            .iter()
            .find(|provider| provider.id == id)
            .ok_or_else(|| {
                format!(
                    "roles.{} names the provider `{id}`, which Harness does not know",
                    role.name()
                )
            })?;
        let choice = crate::session::worker_choices(
            context.probe.as_ref(),
            std::slice::from_ref(definition),
            &settings.pickers,
        )
        .pop()
        .expect("one provider gives one choice");
        if let Some(reason) = choice.reason {
            return Err(format!("{id} cannot run a worker: {reason}"));
        }
        Ok((definition.clone(), choice))
    }

    fn resolve(
        &self,
        settings: &Settings,
        role: Role,
        selection: Selection,
    ) -> Result<
        (
            RoleAssignment,
            String,
            ProviderDefinition,
            harness_contracts::MainAgentChoice,
        ),
        String,
    > {
        let mut assignment =
            crate::settings::role_assignment(settings, role, &self.0.context.main_provider);
        let manual = self.overrides().remove(role.name());
        let explicit = selection.explicit_model();
        let retry = matches!(selection, Selection::Retry { .. });
        let pick = match selection {
            Selection::Task(pick) => pick,
            Selection::Retry {
                previous_provider,
                previous_model,
                model,
                ..
            } => {
                if manual.as_ref().is_some_and(|id| id != &previous_provider) {
                    Pick {
                        provider: None,
                        model,
                    }
                } else {
                    Pick {
                        provider: Some(previous_provider),
                        model: model.or(previous_model),
                    }
                }
            }
        };
        if let (Some(manual), Some(requested)) = (&manual, &pick.provider)
            && manual != requested
        {
            return Err(format!(
                "This thread assigns {} to {manual}. Omit the provider or request {manual}.",
                role.name()
            ));
        }
        let pinned = manual.is_some() || pick.provider.is_some();
        let source = if manual.is_some() {
            "Thread override"
        } else if pick.provider.is_some() {
            "Task request"
        } else if settings
            .roles
            .get(role)
            .is_some_and(|r| r.provider.is_some())
        {
            "Role setting"
        } else {
            "Main agent's provider"
        };
        if let Some(id) = manual.or(pick.provider)
            && id != assignment.provider
        {
            assignment.provider = id;
            assignment.model = None;
        }
        if pick.model.is_some() {
            assignment.model = pick.model;
        }
        let mut reason = format!("{source}: {}", assignment.provider);
        let (definition, choice) = match self.available(settings, role, &assignment.provider) {
            Ok(route) => route,
            Err(error) if !pinned && assignment.model.is_none() => {
                let allowed = settings
                    .roles
                    .allowed_providers
                    .as_deref()
                    .unwrap_or_default();
                let route = allowed
                    .iter()
                    .filter(|id| **id != assignment.provider)
                    .find_map(|id| self.available(settings, role, id).ok())
                    .ok_or_else(|| {
                        format!("{error} No available alternative in roles.allowedProviders.")
                    })?;
                reason = format!("{} was next in the allowed list. {error}", route.0.id);
                assignment.provider.clone_from(&route.0.id);
                route
            }
            Err(error) => return Err(error),
        };
        let kept_only = restricted_models(settings, &assignment.provider);
        if let Some(model) = &mut assignment.model
            && (explicit || kept_only)
        {
            let offered = choice.models.iter().find(|m| m.id == *model).or_else(|| {
                choice
                    .models
                    .iter()
                    .find(|m| !retry && m.name.eq_ignore_ascii_case(model))
            });
            if let Some(offered) = offered {
                model.clone_from(&offered.id);
            } else if kept_only {
                let kept: Vec<&str> = choice.models.iter().map(|m| m.id.as_str()).collect();
                return Err(format!(
                    "{} is not a model Lucas keeps for {}; use one of {}",
                    model,
                    assignment.provider,
                    kept.join(", ")
                ));
            } else {
                return Err(format!(
                    "Model {model} is not available on {}. No prompt sent.",
                    assignment.provider
                ));
            }
        }
        assignment.thought_level.clone_from(&choice.reasoning);
        Ok((assignment, reason, definition, choice))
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
        self.table()
            .retain(|_, entry| !entry.status.state.finished());
    }

    /// Spec 36: removes finished builders' worktrees when the run ends, unless they are kept.
    pub fn run_ended(&self) {
        if self.settings().workers.keep_worktrees {
            return;
        }
        let trees: Vec<Worktree> = self
            .table()
            .values_mut()
            .filter(|entry| entry.status.state.finished())
            .filter_map(|entry| entry.worktree.take())
            .collect();
        for tree in trees {
            if let Err(reason) = tree.remove(&self.0.context.project) {
                (self.0.context.record)(
                    None,
                    ThreadEvent::Error {
                        message: format!("could not remove {}: {reason}", tree.path.display()),
                    },
                );
            }
        }
    }

    /// Spec 31 to 33: checks the role and starts the worker in the background.
    pub fn delegate(&self, role: &str, brief: &str) -> Result<WorkerStatus, String> {
        self.delegate_task(role, brief, None, None, Pick::default())
    }

    /// `delegate` with the plain-words title and the issue or unit the thread view shows (spec 59).
    pub fn delegate_task(
        &self,
        role: &str,
        brief: &str,
        title: Option<String>,
        group: Option<String>,
        pick: Pick,
    ) -> Result<WorkerStatus, String> {
        let group = if let Some(name) = group {
            let name = name.trim().to_owned();
            let definition = (self.0.context.check_group)(&name)?.map(|node| node.task);
            Some(TaskGroup { name, definition })
        } else {
            None
        };
        self.delegate_scoped(role, brief, title, group, Selection::Task(pick), None)
    }

    pub(crate) fn delegate_scoped(
        &self,
        role: &str,
        brief: &str,
        title: Option<String>,
        group: Option<TaskGroup>,
        pick: Selection,
        dispatch: Option<crate::queue::Dispatch<'_>>,
    ) -> Result<WorkerStatus, String> {
        let stop_asked = Arc::new(AtomicBool::new(false));
        let permit = dispatch
            .as_ref()
            .map(|queue| queue.permit(Arc::clone(&stop_asked)));
        if permit.as_ref().is_some_and(|allowed| !allowed()) {
            return Err("Queue approval expired.".into());
        }
        let context = &self.0.context;
        let role = Role::from_name(role).ok_or_else(|| {
            format!("no role named `{role}`; roles are reader, builder, verifier, reviewer, judge")
        })?;
        if brief.trim().is_empty() {
            return Err("the brief is empty; give the files, the target shape and the check that decides done".into());
        }
        let plan_revision = (context.worker_plan)(role)?;
        if let Selection::Retry {
            plan_revision: previous,
            ..
        } = &pick
            && *previous != plan_revision
        {
            return Err(REPLACED_PLAN.into());
        }
        let cached;
        let settings = if let Some(dispatch) = &dispatch {
            if dispatch.plan_revision != plan_revision {
                return Err(REPLACED_PLAN.into());
            }
            self.set_settings(dispatch.settings.clone());
            dispatch.settings
        } else {
            cached = if matches!(pick, Selection::Retry { .. }) {
                let current = self.effective_settings()?;
                Self::worker_limit(&current)?;
                current
            } else {
                self.settings()
            };
            &cached
        };
        let (assignment, routing_reason, ..) = self.resolve(settings, role, pick.clone())?;
        self.check_current_policy(&assignment.provider)?;
        crate::mcp::extra_servers(&settings.mcp_servers, role.into())?;
        let asks = context.asker.is_some() && settings.gate.worker_questions;
        let prompt = worker_prompt(&context.work_skill, role, brief, asks)?;

        let id = format!("w{}", self.0.next.fetch_add(1, Ordering::SeqCst));
        let worktree = if role == Role::Builder {
            Some(worktree::create(
                &context.project,
                &context.worktrees.join(&id),
            )?)
        } else {
            None
        };
        let cwd = worktree
            .as_ref()
            .map_or_else(|| context.project.clone(), |tree| tree.path.clone());
        let status = WorkerStatus {
            routing_reason: Some(routing_reason.clone()),
            id: id.clone(),
            role,
            provider: assignment.provider.clone(),
            model: assignment.model.clone(),
            ran_on: None,
            model_set: false,
            state: WorkerState::Queued,
            report: None,
            files: Vec::new(),
            input_tokens: 0,
            output_tokens: 0,
        };
        let stop_signal = Arc::new(Notify::new());
        self.table().insert(
            id.clone(),
            Entry {
                admitted: false,
                permit: permit.clone(),
                status: status.clone(),
                live: None,
                process: None,
                stop_asked,
                stop_signal: Arc::clone(&stop_signal),
                worktree,
                accepted: false,
                task: Task {
                    plan_revision,
                    role,
                    brief: brief.to_owned(),
                    title: title.clone(),
                    group: group.clone(),
                },
                messages: Vec::new(),
                message_signal: Arc::new(Notify::new()),
                stop_note: None,
            },
        );
        if let Some(dispatch) = dispatch {
            dispatch.register(&id);
        }
        (context.record)(
            None,
            ThreadEvent::WorkerQueued {
                routing_reason: Some(routing_reason),
                worker: id.clone(),
                role,
                provider: assignment.provider.clone(),
                title,
                group: group.map(|group| group.name),
            },
        );
        let workers = self.clone();
        tokio::spawn(async move {
            let current = tokio::select! {
                biased;
                () = stop_signal.notified() => {
                    workers.finish_now(&id, WorkerState::Stopped, "stopped before it started".into());
                    return;
                }
                result = workers.admit(&id, role) => match result {
                    Ok(current) => current,
                    Err(reason) => {
                        workers.finish(&id, Err(reason)).await;
                        return;
                    }
                },
            };
            if permit.as_ref().is_some_and(|allowed| !allowed()) {
                workers.finish_now(&id, WorkerState::Stopped, "Queue approval expired.".into());
                return;
            }
            if workers.stopped_before_start(&id) {
                return;
            }
            let result = workers.run(&id, current, pick, &cwd, &prompt).await;
            workers.finish(&id, result).await;
        });
        Ok(status)
    }

    fn worker_limit(settings: &Settings) -> Result<usize, String> {
        let limit = settings.workers.max_parallel as usize;
        if limit == 0 {
            return Err("workers.maxParallel is zero.".into());
        }
        Ok(limit)
    }

    async fn admit(&self, id: &str, role: Role) -> Result<crate::settings::WorkerSettings, String> {
        let _turn = self.0.admission.lock().await;
        loop {
            let changed = self.0.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            let occupied = self.table().values().filter(|entry| entry.admitted).count();
            let context = &self.0.context;
            let current =
                crate::settings::worker_settings(&context.global_settings, &context.project, role)?;
            let limit = Self::worker_limit(&current.settings)?;
            if occupied < limit {
                let mut table = self.table();
                let entry = table
                    .get_mut(id)
                    .ok_or_else(|| format!("no worker `{id}` in this run"))?;
                entry.admitted = true;
                return Ok(current);
            }
            changed.await;
        }
    }

    pub(crate) fn effective_settings(&self) -> Result<Settings, String> {
        let context = &self.0.context;
        crate::settings::load_for_project(&context.global_settings, Some(&context.project))
    }

    fn check_current_policy(&self, provider: &str) -> Result<(), String> {
        crate::settings::check_provider(&self.effective_settings()?, provider)
    }

    fn stopped_before_start(&self, id: &str) -> bool {
        let stopped = self
            .table()
            .get(id)
            .is_some_and(|entry| entry.stop_asked.load(Ordering::Acquire));
        if stopped {
            self.finish_now(id, WorkerState::Stopped, "stopped before it started".into());
        }
        stopped
    }

    fn set_state(&self, id: &str, state: WorkerState) {
        if let Some(entry) = self.table().get_mut(id) {
            entry.status.state = state;
        }
        self.0.changed.notify_waiters();
    }

    fn finish_now(&self, id: &str, mut state: WorkerState, mut report: String) {
        let files = {
            let mut table = self.table();
            match table.get_mut(id) {
                Some(entry) => {
                    if let Some(tree) = &entry.worktree {
                        entry.status.files = tree.changed_files().unwrap_or_default();
                    }
                    if entry.stop_asked.load(Ordering::Acquire) && state != WorkerState::Stopped {
                        state = WorkerState::Stopped;
                        report = entry
                            .stop_note
                            .take()
                            .unwrap_or_else(|| "stopped by the main agent or Lucas".into());
                    }
                    entry.admitted = false;
                    entry.status.state = state;
                    entry.status.report = Some(report.clone());
                    entry.live = None;
                    entry.process = None;
                    entry.status.files.clone()
                }
                None => Vec::new(),
            }
        };
        (self.0.context.record)(
            None,
            ThreadEvent::WorkerFinished {
                worker: id.to_owned(),
                state,
                report,
                files,
            },
        );
        self.0.changed.notify_waiters();
    }

    async fn finish(&self, id: &str, result: Result<String, String>) {
        let process = self
            .table()
            .get_mut(id)
            .and_then(|entry| entry.process.take());
        if let Some(agent) = process {
            agent.stop().await;
        }
        let (state, report) = match result {
            Ok(report) => (WorkerState::Done, report),
            Err(reason) => (WorkerState::Failed, reason),
        };
        self.finish_now(id, state, report);
    }

    async fn run(
        &self,
        id: &str,
        current: crate::settings::WorkerSettings,
        pick: Selection,
        cwd: &Path,
        prompt: &str,
    ) -> Result<String, String> {
        let context = &self.0.context;
        let crate::settings::WorkerSettings {
            settings,
            project_model,
        } = current;
        let (role, plan_revision, group, permit) = {
            let table = self.table();
            let entry = table
                .get(id)
                .ok_or_else(|| format!("no worker `{id}` in this run"))?;
            (
                entry.task.role,
                entry.task.plan_revision,
                entry.task.group.clone(),
                entry.permit.clone(),
            )
        };
        let (assignment, reason, definition, choice) =
            self.resolve(&settings, role, pick.clone())?;
        let restricted = restricted_models(&settings, &assignment.provider);
        let confirm = project_model
            || pick.explicit_model()
            || matches!(
                &pick,
                Selection::Retry { previous_provider, previous_model: Some(_), .. }
                    if previous_provider == &assignment.provider
            );
        if let Some(group) = &group {
            group.check(id, context)?;
        }
        {
            let mut table = self.table();
            self.check_separation(&settings, role, &assignment.provider, &table)?;
            let entry = table
                .get_mut(id)
                .ok_or_else(|| format!("no worker {id} in this run"))?;
            entry.status.provider.clone_from(&assignment.provider);
            entry.status.model.clone_from(&assignment.model);
            entry.status.routing_reason = Some(reason);
        }
        let record = Arc::clone(&context.record);
        let worker = id.to_owned();
        let tagged: Tagged = Arc::new(move |event| record(Some(&worker), event));
        let mut gate = WorkerGate::new(
            assignment.role,
            &context.project,
            cwd,
            &settings,
            Arc::clone(&tagged),
        )?;
        gate.permit = permit.clone();
        let tools = context
            .mcp
            .register(Arc::new(WorkerTools {
                permit: permit.clone(),
                work_skill: context.work_skill.clone(),
                record: Arc::clone(&tagged),
                asker: context
                    .asker
                    .clone()
                    .filter(|_| settings.gate.worker_questions),
                label: format!("The {} ({id})", assignment.role.name()),
            }))
            .map_err(|error| format!("could not open the worker's MCP access: {error}"))?;
        let (stop_signal, message_signal) = self
            .table()
            .get(id)
            .map(|entry| {
                (
                    Arc::clone(&entry.stop_signal),
                    Arc::clone(&entry.message_signal),
                )
            })
            .unwrap_or_default();
        let task = async {
            let (sender, mut events) = mpsc::unbounded_channel();
            if (context.worker_plan)(role)? != plan_revision {
                return Err(REPLACED_PLAN.into());
            }
            let agent = Arc::new(
                AgentConnection::spawn(&definition, Arc::new(gate), sender)
                    .map_err(|error| error.to_string())?,
            );
            if let Some(entry) = self.table().get_mut(id) {
                entry.process = Some(Arc::clone(&agent));
            }
            self.set_state(id, WorkerState::Running);
            agent
                .initialize()
                .await
                .map_err(|error| error.to_string())?;
            let mut servers = vec![context.mcp.acp_server(&tools)];
            if permit.is_none() {
                servers.extend(crate::mcp::extra_servers(
                    &settings.mcp_servers,
                    assignment.role.into(),
                )?);
            }
            let created = agent
                .new_session(cwd, servers)
                .await
                .map_err(|error| error.to_string())?;
            let session = created.session_id.clone();
            if let Some(mode) = &choice.mode {
                let current = created
                    .modes
                    .as_ref()
                    .map(|modes| modes.current_mode_id.0.to_string());
                if current.as_deref() != Some(mode.as_str()) {
                    agent
                        .set_mode(&session, mode)
                        .await
                        .map_err(|error| error.to_string())?;
                }
            }
            let options = created.config_options.as_deref().unwrap_or_default();
            let mut wanted = assignment.model.as_deref();
            if restricted && wanted.is_none() {
                let (offered, current) =
                    select_options(options, acp::SessionConfigOptionCategory::Model);
                let eligible = choice
                    .models
                    .iter()
                    .find(|m| Some(&m.id) == current.as_ref())
                    .or_else(|| {
                        choice
                            .models
                            .iter()
                            .find(|m| offered.iter().any(|live| live.id == m.id))
                    })
                    .ok_or("No configured model is available in this session. No prompt sent.")?;
                wanted = Some(&eligible.id);
            }
            let (model, model_set, after) = if (confirm || restricted)
                && let Some(wanted) = wanted
            {
                let updated = confirm_model(&agent, &session, options, wanted).await?;
                (Some(wanted.to_owned()), true, updated)
            } else {
                choose_option(
                    &agent,
                    &session,
                    options,
                    acp::SessionConfigOptionCategory::Model,
                    assignment.model.as_deref(),
                )
                .await
            };
            // A new model can offer other levels, so the level is set from the options after it.
            if assignment.thought_level.is_some() {
                let options = after
                    .or_else(|| created.config_options.clone())
                    .unwrap_or_default();
                choose_option(
                    &agent,
                    &session,
                    &options,
                    acp::SessionConfigOptionCategory::ThoughtLevel,
                    assignment.thought_level.as_deref(),
                )
                .await;
            }
            let current =
                crate::settings::worker_settings(&context.global_settings, &context.project, role)?;
            crate::settings::check_provider(&current.settings, &assignment.provider)?;
            let (latest, _, _, allowed) = self.resolve(&current.settings, role, pick)?;
            if latest.provider != assignment.provider {
                return Err("The worker provider changed during startup. No prompt sent.".into());
            }
            let limited = restricted_models(&current.settings, &latest.provider);
            if (limited && !allowed.models.iter().any(|m| Some(&m.id) == model.as_ref()))
                || ((current.project_model || limited)
                    && latest.model.is_some()
                    && latest.model != model)
            {
                return Err(
                    "The session model no longer matches project settings. No prompt sent.".into(),
                );
            }
            if let Some(group) = &group {
                group.check(id, context)?;
            }
            if (context.worker_plan)(role)? != plan_revision {
                return Err(REPLACED_PLAN.into());
            }
            if let Some(entry) = self.table().get_mut(id) {
                entry.live = Some((Arc::clone(&agent), session.clone()));
                entry.status.ran_on = model.clone();
                entry.status.model_set = model_set;
            }
            tagged(ThreadEvent::WorkerStarted {
                worker: id.to_owned(),
                role: assignment.role,
                provider: assignment.provider.clone(),
                model,
                model_set,
            });
            let mut transcript = Transcript::new(Arc::clone(&tagged));
            self.0.changed.notify_waiters();
            let mut text = prompt.to_owned();
            let response = loop {
                let response = {
                    if permit.as_ref().is_some_and(|allowed| !allowed()) {
                        return Err("Queue approval expired.".into());
                    }
                    let prompt_call = agent.prompt(&session, &text);
                    tokio::pin!(prompt_call);
                    loop {
                        tokio::select! {
                            biased;
                            Some(event) = events.recv() => transcript.take(event.notification.update),
                            response = &mut prompt_call => {
                                while let Ok(event) = events.try_recv() {
                                    transcript.take(event.notification.update);
                                }
                                break response;
                            }
                            // Spec 71: Lucas wrote to the worker: its turn stops and takes his words.
                            () = message_signal.notified() => {
                                let _ = agent.cancel(&session);
                            }
                        }
                    }
                };
                transcript.flush();
                let response = response.map_err(|error| error.to_string())?;
                if let Some(usage) = &response.usage {
                    tagged(ThreadEvent::Usage {
                        input_tokens: usage.input_tokens,
                        output_tokens: usage.output_tokens,
                    });
                    if let Some(entry) = self.table().get_mut(id) {
                        entry.status.input_tokens += usage.input_tokens;
                        entry.status.output_tokens += usage.output_tokens;
                    }
                }
                let words = match self.table().get_mut(id) {
                    Some(entry) if !entry.stop_asked.load(Ordering::Acquire) => {
                        std::mem::take(&mut entry.messages)
                    }
                    _ => Vec::new(),
                };
                if words.is_empty() {
                    break response;
                }
                for words in &words {
                    tagged(ThreadEvent::UserMessage {
                        text: words.clone(),
                        attachments: Vec::new(),
                    });
                }
                text = format!(
                    "Lucas, who follows this thread, writes to you:\n\n{}\n\nTake it into account and go on with your task. Your report still goes to your parent.",
                    words.join("\n\n")
                );
            };
            let stop_reason = serde_json::to_value(response.stop_reason)
                .ok()
                .and_then(|value| value.as_str().map(str::to_owned))
                .unwrap_or_default();
            tagged(ThreadEvent::TurnEnded {
                stop_reason: stop_reason.clone(),
            });
            if response.stop_reason != acp::StopReason::EndTurn {
                return Err(format!("the worker's turn ended with {stop_reason}"));
            }
            Ok(transcript.last_message())
        };
        tokio::pin!(task);
        let result = tokio::select! {
            biased;
            () = stop_signal.notified() => {
                let live = self.table().get(id).and_then(|entry| entry.live.clone());
                if let Some((agent,session)) = live && agent.cancel(&session).is_ok() {
                    let grace = Duration::from_secs(settings.workers.wait_seconds);
                    let _ = tokio::time::timeout(grace, &mut task).await;
                }
                Err("Worker stopped.".into())
            }
            result = &mut task => result,
        };
        context.mcp.unregister(&tools);
        result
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

    pub fn mark_restarts(&self, view: &mut harness_contracts::ThreadView) {
        if view.workers.is_empty() {
            return;
        }
        let overrides = self.overrides();
        let graph = view.graph.as_deref_mut().unwrap_or_default();
        let settings = self.effective_settings().ok();
        for row in &mut view.workers {
            row.restart_provider = overrides.get(row.role.name()).cloned();
            row.can_restart = false;
            row.restart_models.clear();
            let Some(settings) = &settings else { continue };
            if view.run.phase == harness_contracts::RunPhase::Ended
                || view.run.user_paused == Some(true)
                || Self::worker_limit(settings).is_err()
            {
                continue;
            }
            let Ok(plan_revision) = (self.0.context.worker_plan)(row.role) else {
                continue;
            };
            let (provider, retry) = {
                let table = self.table();
                let Some(entry) = table.get(&row.id) else {
                    continue;
                };
                if entry.permit.is_some()
                    || entry.task.plan_revision != plan_revision
                    || entry.status.state == WorkerState::Queued
                    || entry.task.group.as_ref().is_some_and(|group| {
                        let node = graph.iter().find(|node| node.task.id == group.name);
                        !group.current(&row.id, node)
                    })
                {
                    continue;
                }
                (
                    row.restart_provider
                        .as_ref()
                        .unwrap_or(&entry.status.provider)
                        .clone(),
                    Selection::retry(&entry.status, None, plan_revision),
                )
            };
            if let Ok((_, choice)) = self.available(settings, row.role, &provider) {
                row.restart_models = choice.models;
                row.can_restart = self.resolve(settings, row.role, retry).is_ok();
            }
        }
        for node in graph {
            node.retry = node.status == "failed"
                && view
                    .workers
                    .iter()
                    .any(|worker| worker.can_restart && node.owner.as_ref() == Some(&worker.id));
        }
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

    /// Spec 32: brings a finished builder's changes into the project's working tree.
    pub(crate) fn accept(&self, id: &str, from_queue_ui: bool) -> Result<Vec<String>, String> {
        let mut table = self.table();
        let entry = table
            .get_mut(id)
            .ok_or_else(|| format!("no worker `{id}` in this run"))?;
        if entry.permit.is_some() != from_queue_ui {
            return Err("Queued changes must be applied manually from the work queue.".into());
        }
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

    /// Cancels the worker's turn; it then stops and reads as stopped.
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

    /// Spec 71: Lucas's words for a worker. A running worker's turn stops and goes on with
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
        if entry.permit.is_some() {
            return Err("Revoke the queue and approve a new brief to change this task.".into());
        }
        entry.messages.push(text.to_owned());
        if entry.status.state == WorkerState::Running {
            entry.message_signal.notify_one();
        }
        Ok(())
    }

    /// Spec 71: Lucas runs a worker's task again, on `model` or the role's. A worker still
    /// running stops; its report names the new one, so the main agent follows it.
    pub fn restart(&self, id: &str, model: Option<String>) -> Result<WorkerStatus, String> {
        if self
            .table()
            .get(id)
            .is_some_and(|entry| entry.permit.is_some())
        {
            return Err("Approve a new queue before repeating this task.".into());
        }
        let (task, previous) = self
            .table()
            .get(id)
            .map(|entry| (entry.task.clone(), entry.status.clone()))
            .ok_or_else(|| format!("no worker `{id}` in this run"))?;
        if let Some(group) = &task.group {
            group.check(id, &self.0.context)?;
        }
        let again = self.delegate_scoped(
            task.role.name(),
            &task.brief,
            task.title,
            task.group,
            Selection::retry(&previous, model.clone(), task.plan_revision),
            None,
        )?;
        let on = model
            .or_else(|| again.model.clone())
            .unwrap_or_else(|| again.provider.clone());
        let note = format!(
            "Lucas ran this task again as {} on {on}; wait for that worker instead.",
            again.id
        );
        {
            let mut table = self.table();
            if let Some(entry) = table.get_mut(id) {
                if entry.status.state.finished() {
                    let report = entry.status.report.take().unwrap_or_default();
                    entry.status.report = Some(format!("{report}\n\n{note}").trim().to_owned());
                } else {
                    entry.stop_note = Some(note);
                }
            }
        }
        self.stop(id)?;
        Ok(again)
    }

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

    /// The MCP calls of the main agent that work on workers.
    pub async fn call(&self, tool: &str, arguments: &Value) -> Option<ToolOutcome> {
        let outcome = match tool {
            "delegate" => {
                let role = arguments["role"].as_str().unwrap_or_default();
                let brief = arguments["brief"].as_str().unwrap_or_default();
                let words = |key: &str| {
                    arguments[key]
                        .as_str()
                        .map(str::trim)
                        .filter(|text| !text.is_empty())
                        .map(str::to_owned)
                };
                let pick = Pick {
                    provider: words("provider"),
                    model: words("model"),
                };
                match self.delegate_task(role, brief, words("title"), words("group"), pick) {
                    Ok(status) => ToolOutcome::ok(
                        json!({
                            "id": status.id,
                            "provider": status.provider,
                            "routingReason": status.routing_reason,
                            "model": status.model,
                            "next": "call wait_workers with this id",
                        })
                        .to_string(),
                    ),
                    Err(reason) => ToolOutcome::refused(reason),
                }
            }
            "wait_workers" => {
                let ids: Vec<String> = arguments["ids"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                if ids.is_empty() {
                    ToolOutcome::refused("give the ids delegate returned")
                } else {
                    let answers: Vec<Value> = self
                        .wait(&ids)
                        .await
                        .into_iter()
                        .map(|answer| match answer {
                            Ok(status) => serde_json::to_value(status).unwrap_or_default(),
                            Err(reason) => json!({"error": reason}),
                        })
                        .collect();
                    ToolOutcome::ok(Value::Array(answers).to_string())
                }
            }
            "accept_worker" => {
                let id = arguments["id"].as_str().unwrap_or_default();
                match self.accept(id, false) {
                    Ok(files) if files.is_empty() => {
                        ToolOutcome::ok(format!("{id} changed no file"))
                    }
                    Ok(files) => ToolOutcome::ok(format!(
                        "applied {id}'s changes to the project: {}. Read the diff and run the check yourself.",
                        files.join(", ")
                    )),
                    Err(reason) => ToolOutcome::refused(reason),
                }
            }
            "stop_worker" => {
                let id = arguments["id"].as_str().unwrap_or_default();
                match self.stop(id) {
                    Ok(()) => ToolOutcome::ok(format!("{id} is stopping")),
                    Err(reason) => ToolOutcome::refused(reason),
                }
            }
            _ => return None,
        };
        Some(outcome)
    }
}

type Tagged = Arc<dyn Fn(ThreadEvent) + Send + Sync>;

/// The worker's first prompt: the beta's rules for every worker and for its role, then the
/// brief, so the rules reach any provider.
fn worker_prompt(work_skill: &Path, role: Role, brief: &str, asks: bool) -> Result<String, String> {
    let read = |relative: &str| {
        mcp::read_playbook(work_skill, relative)
            .map_err(|reason| format!("cannot brief a {}: {reason}", role.name()))
    };
    let rules = read("worker.md")?;
    let mut role_rules = read(&format!("workers/{}.md", role.name()))?;
    if role == Role::Reviewer {
        role_rules.push_str("\nStart each finding on its own line with P1 for high priority, P2 for a required correction, or P3 for optional polish. End with CHANGES_REQUESTED for any P1 or P2, otherwise APPROVED. When a review cannot run, explain why and end with INCONCLUSIVE.");
    }
    // Lucas wants questions from workers to reach him on a card, as a coordinator relays them.
    let asking = if asks {
        "\n\nIn Harness, where the rules say to stop and report to your parent over a choice only Lucas can make (product behavior, a public interface, a new dependency, a system outside this repository), post the question with ask_user. The coordinator receives the answer. Continue unrelated work without waiting. Decide reversible details yourself."
    } else {
        ""
    };
    Ok(format!(
        "You are a {} worker in a Harness thread. Files the rules name under skills/work/ are read with the read_playbook tool of the MCP server named {}.{asking}\n\n{rules}\n\n{role_rules}\n\nYour brief follows.\n\n{brief}",
        role.name(),
        mcp::SERVER_NAME
    ))
}

/// The select option of one category (model, thought level) a session offers.
fn select_of(
    options: &[acp::SessionConfigOption],
    category: acp::SessionConfigOptionCategory,
) -> Option<(&acp::SessionConfigId, &acp::SessionConfigSelect)> {
    options
        .iter()
        .find_map(|option| match (&option.kind, &option.category) {
            (acp::SessionConfigKind::Select(select), Some(found)) if *found == category => {
                Some((&option.id, select))
            }
            _ => None,
        })
}

fn values_of(select: &acp::SessionConfigSelect) -> Vec<&acp::SessionConfigSelectOption> {
    match &select.options {
        acp::SessionConfigSelectOptions::Ungrouped(options) => options.iter().collect(),
        acp::SessionConfigSelectOptions::Grouped(groups) => groups
            .iter()
            .flat_map(|group| group.options.iter())
            .collect(),
        _ => Vec::new(),
    }
}

/// The values a session offers in one category, and the current one.
pub fn select_options(
    options: &[acp::SessionConfigOption],
    category: acp::SessionConfigOptionCategory,
) -> (Vec<ModelOption>, Option<String>) {
    let Some((_, select)) = select_of(options, category) else {
        return (Vec::new(), None);
    };
    let values = values_of(select)
        .into_iter()
        .map(|option| ModelOption {
            id: option.value.0.to_string(),
            name: option.name.clone(),
        })
        .collect();
    (values, Some(select.current_value.0.to_string()))
}

/// A probe or an explicit choice must not spend a turn on a different model.
pub(crate) async fn confirm_model(
    agent: &AgentConnection,
    session: &acp::SessionId,
    options: &[acp::SessionConfigOption],
    wanted: &str,
) -> Result<Option<Vec<acp::SessionConfigOption>>, String> {
    let category = acp::SessionConfigOptionCategory::Model;
    let (models, current) = select_options(options, category.clone());
    if current.as_deref() == Some(wanted) {
        return Ok(None);
    }
    if !models.iter().any(|m| m.id == wanted) {
        return Err(format!("Model {wanted} is not available. No prompt sent."));
    }
    let (_, _, updated) =
        choose_option(agent, session, options, category.clone(), Some(wanted)).await;
    let (_, selected) = select_options(updated.as_deref().unwrap_or_default(), category);
    if selected.as_deref() != Some(wanted) {
        return Err(format!("Could not confirm model {wanted}. No prompt sent."));
    }
    Ok(updated)
}

/// Sets the value `wanted` names in one category, when the agent offers it. Returns the value
/// the session runs on, if the agent says, whether it is the one wanted, and the session's
/// options after the change (a new model can offer other thought levels).
pub(crate) async fn choose_option(
    agent: &AgentConnection,
    session: &acp::SessionId,
    options: &[acp::SessionConfigOption],
    category: acp::SessionConfigOptionCategory,
    wanted: Option<&str>,
) -> (Option<String>, bool, Option<Vec<acp::SessionConfigOption>>) {
    let Some((config, select)) = select_of(options, category) else {
        return (None, false, None);
    };
    let current = select.current_value.0.to_string();
    let Some(wanted) = wanted else {
        return (Some(current), false, None);
    };
    let values = values_of(select);
    let found = values
        .iter()
        .find(|option| option.value.0.as_ref() == wanted)
        .or_else(|| {
            values
                .iter()
                .find(|option| option.name.eq_ignore_ascii_case(wanted))
        });
    let Some(found) = found else {
        return (Some(current), false, None);
    };
    let value = found.value.0.to_string();
    match agent.set_config_option(session, &config.0, &value).await {
        Ok(response) => (Some(value), true, Some(response.config_options)),
        Err(_) => (Some(current), false, None),
    }
}

/// The worker's streamed updates, joined into messages for the ledger. The last message is the
/// report.
struct Transcript {
    record: Tagged,
    text: String,
    thought: bool,
    last: String,
}

impl Transcript {
    fn new(record: Tagged) -> Self {
        Self {
            record,
            text: String::new(),
            thought: false,
            last: String::new(),
        }
    }

    fn flush(&mut self) {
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

    fn chunk(&mut self, thought: bool, text: &str) {
        if thought != self.thought {
            self.flush();
            self.thought = thought;
        }
        self.text.push_str(text);
    }

    fn take(&mut self, update: acp::SessionUpdate) {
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

    fn last_message(&mut self) -> String {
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

/// Spec 37 and 38: what a worker may change and run.
struct WorkerGate {
    permit: Option<crate::queue::Permit>,
    role: Role,
    evidence: PathBuf,
    /// Where the worker works: a builder's worktree, else the project.
    cwd: PathBuf,
    refuse: Vec<Regex>,
    record: Tagged,
}

impl WorkerGate {
    fn new(
        role: Role,
        project: &Path,
        cwd: &Path,
        settings: &Settings,
        record: Tagged,
    ) -> Result<Self, String> {
        let refuse = settings
            .gate
            .worker_refuse_patterns
            .iter()
            .map(|pattern| {
                RegexBuilder::new(pattern)
                    .case_insensitive(true)
                    .build()
                    .map_err(|error| {
                        format!("gate.workerRefusePatterns has a bad pattern: {error}")
                    })
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            role,
            permit: None,
            evidence: real(&project.join(EVIDENCE)),
            cwd: real(cwd),
            refuse,
            record,
        })
    }

    fn decide(&self, rule: &str, subject: &str, refusal: Option<String>) -> GateDecision {
        match refusal {
            Some(reason) => {
                (self.record)(gate_event(rule, subject, Decision::Refused, &reason));
                GateDecision::Refuse { reason }
            }
            None => {
                (self.record)(gate_event(rule, subject, Decision::Allowed, "allowed"));
                GateDecision::Allow
            }
        }
    }

    fn change(&self, paths: &[PathBuf], subject: &str) -> GateDecision {
        let refusal = match self.role {
            Role::Reader | Role::Reviewer | Role::Judge => Some(format!(
                "A {} changes no file. Put what should change in your report.",
                self.role.name()
            )),
            Role::Verifier => {
                let outside = paths.is_empty()
                    || paths
                        .iter()
                        .any(|path| !real(path).starts_with(&self.evidence));
                outside.then(|| {
                    format!(
                        "A verifier changes files only under the run's evidence folder, {}.",
                        self.evidence.display()
                    )
                })
            }
            Role::Builder => {
                let outside =
                    paths.is_empty() || paths.iter().any(|path| !real(path).starts_with(&self.cwd));
                outside.then(|| {
                    format!(
                        "A builder changes files only in its own worktree, {}.",
                        self.cwd.display()
                    )
                })
            }
        };
        self.decide("worker-change", subject, refusal)
    }

    fn command(&self, command: &str) -> GateDecision {
        let refusal = self
            .refuse
            .iter()
            .any(|pattern| pattern.is_match(command))
            .then(|| NEVER.to_owned());
        if refusal.is_none() {
            return GateDecision::Allow;
        }
        self.decide("worker-never", command, refusal)
    }
}

impl Gate for WorkerGate {
    fn check(&self, _provider: &str, request: GateRequest) -> GateFuture {
        if let Some(allowed) = &self.permit {
            let denied = !allowed()
                || matches!(&request, GateRequest::Permission(req)
                if !matches!(req.tool_call.fields.kind, Some(acp::ToolKind::Read | acp::ToolKind::Search | acp::ToolKind::Edit)));
            if denied {
                let decision = self.decide(
                    "queue",
                    "worker action",
                    Some("Outside the approved queue actions.".into()),
                );
                return Box::pin(async move { decision });
            }
        }
        let decision = match request {
            GateRequest::ReadFile { .. } => GateDecision::Allow,
            GateRequest::WriteFile { path, .. } => {
                let subject = format!("write {}", path.display());
                self.change(&[path], &subject)
            }
            GateRequest::Permission(request) => {
                let fields = &request.tool_call.fields;
                match fields.kind {
                    Some(acp::ToolKind::Edit | acp::ToolKind::Delete | acp::ToolKind::Move) => {
                        let paths: Vec<PathBuf> = fields
                            .locations
                            .iter()
                            .flatten()
                            .map(|location| location.path.clone())
                            .collect();
                        self.change(&paths, &fields.title.clone().unwrap_or_default())
                    }
                    Some(acp::ToolKind::Execute) => self.command(&command_of(fields)),
                    _ => GateDecision::Allow,
                }
            }
        };
        Box::pin(async move { decision })
    }
}

/// A worker's MCP tools.
struct WorkerTools {
    permit: Option<crate::queue::Permit>,
    work_skill: PathBuf,
    record: Tagged,
    /// None when Lucas turned worker questions off.
    asker: Option<Arc<dyn Asker>>,
    /// Who asks, as the card says it.
    label: String,
}

const WORKER_LATE_ANSWER: &str = "Lucas has not answered yet. Make the choice you can undo, say in your report which you made and that Lucas has the question, and go on; for product behavior, a public interface, a new dependency or a system outside this repository, stop and report instead. His answer goes to the main agent.";

impl ToolHandler for WorkerTools {
    fn call(&self, tool: &str, arguments: Value) -> ToolFuture {
        let outcome = match tool {
            _ if self.permit.as_ref().is_some_and(|allowed| !allowed()) => {
                ToolOutcome::refused("Queue approval expired.")
            }
            "read_playbook" => {
                let path = arguments["path"].as_str().unwrap_or_default();
                match mcp::read_playbook(&self.work_skill, path) {
                    Ok(text) => ToolOutcome::ok(text),
                    Err(reason) => ToolOutcome::refused(reason),
                }
            }
            "ask_user" => match &self.asker {
                Some(asker) => {
                    let question = format!(
                        "{} asks: {}",
                        self.label,
                        arguments["question"].as_str().unwrap_or_default()
                    );
                    let options = arguments["options"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect();
                    // ask_card publishes before returning the receiver. A dropped receiver
                    // routes the eventual answer to the coordinator as a follow-up.
                    drop(asker.ask_card(crate::run_gate::CardRequest {
                        question,
                        options,
                        ..Default::default()
                    }));
                    ToolOutcome::ok(WORKER_LATE_ANSWER)
                }
                None => {
                    (self.record)(gate_event(
                        "worker-question",
                        arguments["question"].as_str().unwrap_or_default(),
                        Decision::Refused,
                        NO_QUESTIONS,
                    ));
                    ToolOutcome::refused(NO_QUESTIONS)
                }
            },
            other => ToolOutcome::refused(format!("no tool named `{other}`")),
        };
        (self.record)(ThreadEvent::ToolUse {
            tool: tool.to_owned(),
            arguments: arguments.to_string(),
            result: outcome.text.clone(),
        });
        Box::pin(async move { outcome })
    }

    fn tools(&self) -> Value {
        mcp::worker_tools()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn provider(id: &str) -> ProviderDefinition {
        ProviderDefinition {
            id: id.into(),
            command: "unused".into(),
            args: Vec::new(),
            env: Default::default(),
            login_hint: None,
        }
    }

    async fn workers(reviewer_other_provider: bool) -> (tempfile::TempDir, Workers) {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::default();
        settings.roles.reviewer_other_provider = reviewer_other_provider;
        let workers = Workers::new(WorkerContext {
            global_settings: dir.path().join("settings.json"),
            providers: vec![provider("claude")],
            probe: None,
            settings,
            main_provider: "claude".into(),
            project: dir.path().to_path_buf(),
            work_skill: dir.path().to_path_buf(),
            worktrees: dir.path().join("worktrees"),
            mcp: Arc::new(McpServer::start(&Default::default()).await.unwrap()),
            record: Arc::new(|_, _| {}),
            worker_plan: Arc::new(|_| Ok(None)),
            check_group: Arc::new(|_| Ok(None)),
            asker: None,
        });
        workers.table().insert(
            "w1".into(),
            test_entry("w1", Role::Builder, WorkerState::Done),
        );
        (dir, workers)
    }

    fn test_entry(id: &str, role: Role, state: WorkerState) -> Entry {
        Entry {
            admitted: false,
            permit: None,
            status: WorkerStatus {
                routing_reason: None,
                id: id.into(),
                role,
                provider: "claude".into(),
                model: None,
                ran_on: None,
                model_set: false,
                state,
                report: None,
                files: Vec::new(),
                input_tokens: 0,
                output_tokens: 0,
            },
            live: None,
            process: None,
            stop_asked: Arc::default(),
            stop_signal: Arc::new(Notify::new()),
            worktree: None,
            accepted: false,
            task: Task {
                plan_revision: None,
                role,
                brief: "b".into(),
                title: None,
                group: None,
            },
            messages: Vec::new(),
            message_signal: Arc::new(Notify::new()),
            stop_note: None,
        }
    }

    #[tokio::test]
    async fn waiting_reader_rechecks_project_limit_when_each_slot_opens() {
        let (dir, workers) = workers(false).await;
        let folder = dir.path().join(".harness");
        std::fs::create_dir(&folder).unwrap();
        let file = folder.join("settings.json");
        std::fs::write(&file, r#"{"workers":{"maxParallel":2}}"#).unwrap();
        for id in ["w1", "w2", "w3"] {
            workers
                .table()
                .insert(id.into(), test_entry(id, Role::Reader, WorkerState::Queued));
        }
        for id in ["w1", "w2"] {
            workers.admit(id, Role::Reader).await.unwrap();
            workers.set_state(id, WorkerState::Running);
        }
        let waiting = workers.admit("w3", Role::Reader);
        tokio::pin!(waiting);
        tokio::select! {
            biased;
            _ = &mut waiting => panic!("reader started with both slots occupied"),
            () = std::future::ready(()) => {}
        }
        std::fs::write(&file, r#"{"workers":{"maxParallel":1}}"#).unwrap();
        workers.finish_now("w1", WorkerState::Done, String::new());
        tokio::select! {
            biased;
            _ = &mut waiting => panic!("reader started while w2 occupied the only slot"),
            () = std::future::ready(()) => {}
        }
        assert!(!workers.table()["w3"].admitted);
        workers.finish_now("w2", WorkerState::Done, String::new());
        tokio::time::timeout(Duration::from_secs(5), waiting)
            .await
            .unwrap()
            .unwrap();
        assert!(workers.table()["w3"].admitted);
    }

    #[tokio::test]
    async fn a_reviewer_may_not_run_on_a_builders_provider() {
        let (_dir, strict) = workers(true).await;
        let refusal = strict.delegate("reviewer", "review it").unwrap_err();
        assert!(
            refusal.contains("may not run on claude, which built"),
            "{refusal}"
        );

        // With the rule off, the next check is the probe, which has not seen claude.
        let (_dir, relaxed) = workers(false).await;
        let refusal = relaxed.delegate("reviewer", "review it").unwrap_err();
        assert!(refusal.contains("probe has not checked it"), "{refusal}");

        strict.new_run();
        let refusal = strict.delegate("reviewer", "review it").unwrap_err();
        assert!(
            refusal.contains("probe has not checked it"),
            "a new run forgets the last run's builders: {refusal}"
        );
    }
}
