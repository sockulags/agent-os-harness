//! The thread's shared gate: cards for the user, permission answers and Harness's own tools.
use super::*;

/// Shows the user a question on a card and waits for their answer.
pub trait Asker: Send + Sync {
    fn ask(&self, question: String, options: Vec<String>) -> AskFuture;

    /// Spec 71: a card with the agent's recommendation, or a plan's steps.
    fn ask_card(&self, card: CardRequest) -> AskFuture {
        self.ask(card.question, card.options)
    }
}

/// Spec 71: what a card shows besides its question and options.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CardRequest {
    pub question: String,
    pub options: Vec<String>,
    pub recommended: Option<String>,
    pub steps: Vec<String>,
    pub plan_revision: Option<u64>,
}

/// Spec 71: the answer on a plan card that approves it.
pub const PLAN_RUN: &str = "Run it";
pub(super) const PLAN_LATE: &str = "The user has not answered yet; the plan card stays open in the thread. End your turn now: the answer will arrive as the next message, and \"Run it\" there approves the plan.";
#[derive(Clone, Copy)]
pub(crate) enum PlanApproval {
    Closed,
    NotRequired,
    Pending,
    Approved(u64),
}

impl PlanApproval {
    pub(crate) fn for_role(self, role: &str) -> Result<Option<u64>, &'static str> {
        match self {
            Self::Closed => Err("The user stopped this work."),
            _ if role == "reader" => Ok(None),
            Self::NotRequired => Ok(None),
            Self::Pending => Err(PLAN_FIRST),
            Self::Approved(revision) => Ok(Some(revision)),
        }
    }
}

pub(super) const PLAN_FIRST: &str = "Propose your plan with propose_plan first: no worker other than a reader starts until the user approves it (gate.planFirst).";

pub type AskFuture = Pin<Box<dyn Future<Output = String> + Send>>;

/// Writes an event to the thread's ledger.
pub type Recorder = Arc<dyn Fn(ThreadEvent) + Send + Sync>;

pub(super) const ALLOW: &str = "Allow";

/// One thread's gate, as both the ACP gate for its agent and the handler of its MCP tools.
/// Clones share the gate.
#[derive(Clone)]
pub struct RunHub(pub(super) Arc<HubInner>);

pub(super) struct HubInner {
    pub(super) gate: Mutex<RunGate>,
    pub(super) work_skill: PathBuf,
    pub(super) record: Recorder,
    pub(super) asker: Arc<dyn Asker>,
}

impl RunHub {
    pub fn new(gate: RunGate, record: Recorder, asker: Arc<dyn Asker>) -> Self {
        Self(Arc::new(HubInner {
            work_skill: gate.config.work_skill.clone(),
            gate: Mutex::new(gate),
            record,
            asker,
        }))
    }

    pub fn plan_revision(&self) -> u64 {
        self.0.lock().state.plan_revision
    }

    pub fn state(&self) -> RunState {
        self.0.lock().state().clone()
    }

    /// Starts a fresh run after the last one ended, for the user's next piece of work.
    pub fn open_new_run(&self) -> Result<(), String> {
        let mut gate = self.0.lock();
        if gate.state.user_paused == Some(true) {
            return Err("The user paused this thread.".into());
        }
        let config = gate.config.clone();
        let next_plan = gate.state.plan_revision + 1;
        *gate = RunGate::open(config)?;
        gate.state.plan_revision = next_plan;
        Ok(())
    }

    /// `gate.reviewRounds`: automatic review fixes before the thread waits for the user.
    pub fn review_rounds(&self) -> u32 {
        self.0.lock().config.settings.review_rounds
    }

    /// Spec 52: the gate's settings after a change.
    pub fn set_settings(&self, settings: GateSettings) -> Result<(), String> {
        self.0.lock().set_settings(settings)
    }

    pub fn set_trust(&self, trust: Trust) {
        self.0.lock().set_trust(trust);
    }

    /// Spec 72: whether the beta's run rules hold in this thread now.
    pub fn run_rules(&self) -> bool {
        self.0.lock().run_rules()
    }

    /// Spec 72: the user's next message; the turn it starts is checked again.
    pub fn user_wrote(&self) -> Result<(), String> {
        self.0.lock().user_wrote()
    }

    pub fn trust(&self) -> Trust {
        self.0.lock().trust()
    }

    pub(crate) fn review_attempt(&self, result: Result<String, String>) {
        let mut gate = self.0.lock();
        gate.state.review_worker = result.as_ref().ok().cloned();
        if let Some(block) = &mut gate.state.blocked {
            match result {
                Ok(id) => {
                    block.worker = Some(id);
                    block.reason = "Review the findings before updating the evidence.".into();
                }
                Err(reason) => {
                    block.worker = None;
                    block.reason = reason;
                }
            }
            gate.state.quality_issue = Some(block.reason.clone());
        }
    }

    /// A delegation can fail, be cancelled, or finish without returning any observations.
    pub fn reviewer_completed(&self) {
        let mut gate = self.0.lock();
        gate.state.reviewer_started = true;
        gate.state.reviewer_completed = Some(true);
    }

    pub(crate) fn delivered_review(&self, id: &str) {
        self.0.lock().state.delivered_review = Some(id.to_owned());
    }

    /// Spec 71: why `delegate` of this role must wait for an approved plan, if it must.
    pub fn plan_refusal(&self, role: &str) -> Option<&'static str> {
        self.plan_approval().for_role(role).err()
    }

    pub(crate) fn plan_approval(&self) -> PlanApproval {
        let gate = self.0.lock();
        if closing(&gate.state) {
            PlanApproval::Closed
        } else if gate.trust() != Trust::Ask || !gate.config.settings.plan_first {
            PlanApproval::NotRequired
        } else if gate.state.plan_approved {
            PlanApproval::Approved(gate.state.plan_revision)
        } else {
            PlanApproval::Pending
        }
    }

    /// Spec 71: marks the plan approved, for a card answered after its tool call returned.
    /// Holds the gate weakly, since the cards it is handed to belong to the gate.
    pub(crate) fn plan_approver(&self) -> Arc<dyn Fn(u64) -> bool + Send + Sync> {
        let hub = Arc::downgrade(&self.0);
        Arc::new(move |revision| {
            hub.upgrade()
                .is_some_and(|hub| hub.lock().approve_plan(revision))
        })
    }

    /// Writes an event to the thread's ledger.
    pub fn record(&self, event: ThreadEvent) {
        self.observe_delivery(&event);
        (self.0.record)(event);
    }

    /// The agent sent its plan: that is the task list the beta asks for before a begin.
    pub fn plan_written(&self) -> u64 {
        let mut gate = self.0.lock();
        gate.task_list_written();
        gate.state.plan_revision
    }

    /// Spec 22, for the session loop. The events are recorded here.
    pub fn turn_ended(&self) -> TurnCheck {
        let (check, events) = self.0.lock().check_turn(true);
        self.0.record_all(events);
        check
    }
}

impl HubInner {
    pub(super) fn lock(&self) -> std::sync::MutexGuard<'_, RunGate> {
        self.gate
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(super) fn replace_plan(
        &self,
        entries: Vec<String>,
        statuses: Vec<String>,
        links: Vec<TaskLink>,
        plan_revision: Option<u64>,
    ) {
        let revision = {
            let mut gate = self.lock();
            gate.task_list_written();
            plan_revision.unwrap_or(gate.state.plan_revision)
        };
        (self.record)(ThreadEvent::Plan {
            entries,
            statuses,
            plan_revision: Some(revision),
        });
        (self.record)(ThreadEvent::TaskLinks {
            links,
            plan_revision: Some(revision),
        });
    }

    pub(super) fn record_all(&self, events: Vec<ThreadEvent>) {
        for event in events {
            (self.record)(event);
        }
    }

    pub(super) fn change(&self, paths: &[PathBuf], subject: &str) -> GateDecision {
        let outcome = {
            let mut gate = self.lock();
            if gate.state.user_paused == Some(true) {
                return GateDecision::Refuse {
                    reason: "The user paused this thread.".into(),
                };
            }
            gate.check_change(paths, subject)
        };
        self.record_all(outcome.events);
        if outcome.allowed {
            GateDecision::Allow
        } else {
            GateDecision::Refuse {
                reason: outcome.message,
            }
        }
    }

    /// Spec 47: at trust level ask, a change the run rules allow still waits for the user.
    pub(super) fn change_with_trust(
        self: Arc<Self>,
        paths: &[PathBuf],
        subject: String,
    ) -> GateFuture {
        let decision = self.change(paths, &subject);
        if decision != GateDecision::Allow {
            return Box::pin(async move { decision });
        }
        let own_file = self.lock().own_file(paths);
        if let Some(path) = own_file {
            let question = format!(
                "The agent wants to change Harness's own file {}. This can loosen its permissions. Allow it?",
                path.display()
            );
            let reason = "Harness's own files change only with the user's approval".to_owned();
            return Box::pin(self.confirm(subject, question, reason));
        }
        if self.lock().trust() != Trust::Ask {
            return Box::pin(async move { decision });
        }
        let question = format!("The agent wants to change files: {subject}. Allow it?");
        let reason = "the thread's trust level asks before every change".to_owned();
        Box::pin(self.confirm(subject, question, reason))
    }

    pub(super) async fn confirm(
        self: Arc<Self>,
        subject: String,
        question: String,
        reason: String,
    ) -> GateDecision {
        (self.record)(gate_event("confirm", &subject, Decision::Asked, &reason));
        let answer = self
            .asker
            .ask(question, vec![ALLOW.into(), "Refuse".into()])
            .await;
        if answer == ALLOW {
            (self.record)(gate_event(
                "confirm",
                &subject,
                Decision::Allowed,
                "The user said yes",
            ));
            GateDecision::Allow
        } else {
            let reason = "The user did not allow this. Do not do it another way; say what you wanted to do and why.".to_owned();
            (self.record)(gate_event("confirm", &subject, Decision::Refused, &reason));
            GateDecision::Refuse { reason }
        }
    }
}

impl ToolHandler for RunHub {
    fn call(&self, tool: &str, arguments: Value) -> ToolFuture {
        let hub = Arc::clone(&self.0);
        let tool = tool.to_owned();
        Box::pin(async move {
            let outcome = match tool.as_str() {
                "read_playbook" => {
                    let path = arguments["path"].as_str().unwrap_or_default();
                    match mcp::read_playbook(&hub.work_skill, path) {
                        Ok(text) => {
                            hub.lock().playbook_read(path);
                            ToolOutcome::ok(text)
                        }
                        Err(reason) => ToolOutcome::refused(reason),
                    }
                }
                "begin_stage" => {
                    let args: BeginArgs =
                        serde_json::from_value(arguments.clone()).unwrap_or_default();
                    let outcome = hub.lock().begin_stage(args);
                    hub.record_all(outcome.events);
                    if outcome.allowed {
                        ToolOutcome::ok(outcome.message)
                    } else {
                        ToolOutcome::refused(outcome.message)
                    }
                }
                "end_run" => {
                    let outcome = hub.lock().end_run();
                    hub.record_all(outcome.events);
                    if outcome.allowed {
                        ToolOutcome::ok(outcome.message)
                    } else {
                        ToolOutcome::refused(outcome.message)
                    }
                }
                "gate_status" => ToolOutcome::ok(hub.lock().status()),
                "write_task_list" => {
                    let links = match crate::graph::links(&arguments["items"]) {
                        Ok(links) => links,
                        Err(reason) => return ToolOutcome::refused(reason),
                    };
                    let (entries, statuses): (Vec<String>, Vec<String>) = arguments["items"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|item| match item {
                            Value::String(text) => Some((text.clone(), "pending".to_owned())),
                            Value::Object(step) => Some((
                                step.get("text")?.as_str()?.to_owned(),
                                step.get("status")
                                    .and_then(Value::as_str)
                                    .unwrap_or("pending")
                                    .to_owned(),
                            )),
                            _ => None,
                        })
                        .unzip();
                    if entries.is_empty() {
                        ToolOutcome::refused("the task list has no items")
                    } else {
                        hub.replace_plan(entries, statuses, links, None);
                        ToolOutcome::ok("task list written. Keep it current.")
                    }
                }
                "ask_user" => {
                    let question = arguments["question"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned();
                    let options: Vec<String> = arguments["options"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect();
                    // Only one of the options can be recommended.
                    let recommended = arguments["recommended"]
                        .as_str()
                        .filter(|choice| options.iter().any(|option| option == choice))
                        .map(str::to_owned);
                    let wait =
                        Duration::from_secs(hub.lock().config.settings.question_wait_seconds);
                    let card = CardRequest {
                        question,
                        options,
                        recommended,
                        ..Default::default()
                    };
                    match tokio::time::timeout(wait, hub.asker.ask_card(card)).await {
                        Ok(answer) => ToolOutcome::ok(answer),
                        // The card stays open; Cards sends the late answer as the user's next message.
                        Err(_) => {
                            hub.lock().awaiting_user();
                            ToolOutcome::ok(LATE_ANSWER)
                        }
                    }
                }
                "propose_plan" => {
                    let summary = arguments["summary"]
                        .as_str()
                        .unwrap_or_default()
                        .trim()
                        .to_owned();
                    let steps: Vec<String> = arguments["steps"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|step| !step.is_empty())
                        .map(str::to_owned)
                        .collect();
                    if steps.is_empty() {
                        ToolOutcome::refused("the plan has no steps")
                    } else {
                        // A previous approval never covers a replacement plan.
                        let revision = {
                            let mut gate = hub.lock();
                            gate.state.plan_revision += 1;
                            gate.state.held_tasks = None;
                            gate.state.plan_approved = false;
                            gate.state.plan_revision
                        };
                        // The plan is the task list too, so the user sees it beside the thread.
                        hub.replace_plan(
                            steps.clone(),
                            vec!["pending".to_owned(); steps.len()],
                            Vec::new(),
                            Some(revision),
                        );
                        let wait =
                            Duration::from_secs(hub.lock().config.settings.question_wait_seconds);
                        let card = CardRequest {
                            question: if summary.is_empty() {
                                "Plan".to_owned()
                            } else {
                                summary
                            },
                            options: vec![PLAN_RUN.to_owned()],
                            recommended: Some(PLAN_RUN.to_owned()),
                            plan_revision: Some(revision),
                            steps,
                        };
                        match tokio::time::timeout(wait, hub.asker.ask_card(card)).await {
                            Ok(answer)
                                if answer == PLAN_RUN && hub.lock().approve_plan(revision) =>
                            {
                                ToolOutcome::ok(
                                    "The user approved the plan. Go ahead with it, and keep the task list current.",
                                )
                            }
                            Ok(answer)
                                if answer.is_empty()
                                    || crate::session::dismissed(&answer)
                                    || answer == PLAN_RUN
                                    || answer == "Reject plan" =>
                            {
                                ToolOutcome::ok(
                                    "The plan was not approved. Hold the proposed work.",
                                )
                            }
                            Ok(answer) => ToolOutcome::ok(format!(
                                "The user wants the plan changed: {answer}\n\nRevise it and call propose_plan again."
                            )),
                            Err(_) => {
                                hub.lock().awaiting_user();
                                ToolOutcome::ok(PLAN_LATE)
                            }
                        }
                    }
                }
                other => ToolOutcome::refused(format!("no tool named `{other}`")),
            };
            (hub.record)(ThreadEvent::ToolUse {
                tool,
                arguments: arguments.to_string(),
                result: outcome.text.clone(),
            });
            outcome
        })
    }
}
