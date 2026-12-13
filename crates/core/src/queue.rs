use crate::run_gate::{PlanApproval, RunHub};
use crate::workers::{Selection, Workers};
use harness_contracts::{
    JobState, QueueAction, QueueJob, QueueState, QueueView, Role, WorkerState,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn token() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    format!(
        "{}-{}-{}",
        crate::clock::now_millis(),
        std::process::id(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    )
}

struct State {
    closed: bool,
    view: QueueView,
    parallel: usize,
    deadline: u64,
    form_run: Option<(String, u64)>,
    run: Option<(String, u64)>,
}

impl State {
    fn new(max_parallel: u32) -> Self {
        Self {
            closed: false,
            view: QueueView {
                token: token(),
                state: QueueState::Idle,
                jobs: vec![],
                max_parallel,
                message: String::new(),
            },
            parallel: 0,
            deadline: 0,
            form_run: None,
            run: None,
        }
    }

    fn pending_builder(&mut self, token: &str, worker: &str) -> Result<&mut QueueJob, String> {
        if self.closed || self.view.token != token || self.view.state == QueueState::Running {
            return Err("Refresh the queue and wait for it to finish.".into());
        }
        self.view
            .jobs
            .iter_mut()
            .find(|job| {
                job.worker.as_deref() == Some(worker)
                    && job.task.role == Role::Builder
                    && job.state == JobState::Done
            })
            .ok_or("Select a finished builder in this queue.".into())
    }

    fn check_decisions(&self) -> Result<(), String> {
        if self
            .view
            .jobs
            .iter()
            .any(|job| job.task.role == Role::Builder && job.state == JobState::Done)
        {
            return Err(
                "Open the work queue and apply or decline each finished builder first.".into(),
            );
        }
        Ok(())
    }

    fn approve(
        &mut self,
        action: QueueAction,
        now: u64,
        run: Option<(String, u64)>,
    ) -> Result<(), String> {
        let QueueAction::Start {
            token: expected,
            minutes,
            parallel,
            tasks,
        } = action
        else {
            return Err("Expected approval.".into());
        };
        if self.closed {
            return Err("The session is closed.".into());
        }
        if expected != self.view.token
            || self.form_run != run
            || self.view.state == QueueState::Running
        {
            return Err("Queue changed. Refresh first.".into());
        }
        self.check_decisions()?;
        if minutes == 0 || parallel == 0 || parallel > self.view.max_parallel || tasks.is_empty() {
            return Err(
                "Choose a positive duration, a valid concurrency limit and at least one task."
                    .into(),
            );
        }
        for (index, task) in tasks.iter().enumerate() {
            if task.brief.trim().is_empty()
                || !matches!(task.role, Role::Reader | Role::Builder)
                || task.after.is_some_and(|p| p as usize >= index)
            {
                return Err(
                    "Each reader or builder needs a brief and can depend only on an earlier task."
                        .into(),
                );
            }
        }
        self.deadline = now.saturating_add(u64::from(minutes) * 60_000);
        self.run = run;
        self.parallel = parallel as usize;
        self.view.token = token();
        self.view.state = QueueState::Running;
        self.view.message = format!(
            "{} minutes · up to {} simultaneous workers",
            minutes, parallel
        );
        self.view.jobs = tasks
            .into_iter()
            .map(|task| QueueJob {
                task,
                state: JobState::Waiting,
                worker: None,
                error: None,
            })
            .collect();
        Ok(())
    }

    fn stop(
        &mut self,
        reason: QueueState,
        mut stop_worker: impl FnMut(&str) -> Option<WorkerState>,
    ) {
        if self.view.state != QueueState::Running {
            return;
        }
        self.view.state = reason;
        for job in &mut self.view.jobs {
            if matches!(job.state, JobState::Running | JobState::Waiting) {
                job.state = match job.worker.as_deref().and_then(&mut stop_worker) {
                    Some(WorkerState::Done) => JobState::Done,
                    Some(WorkerState::Failed) => JobState::Failed,
                    _ => JobState::Cancelled,
                };
            }
        }
    }

    fn next(&mut self, now: u64) -> Option<usize> {
        if self.view.state != QueueState::Running || now >= self.deadline {
            return None;
        }
        let limit = self.parallel.min(self.view.max_parallel as usize);
        let running = self
            .view
            .jobs
            .iter()
            .filter(|j| j.state == JobState::Running)
            .count();
        if running > 0 && running >= limit {
            return None;
        }
        for index in 0..self.view.jobs.len() {
            let job = &self.view.jobs[index];
            if job.state != JobState::Waiting {
                continue;
            }
            if limit == 0 {
                self.view.jobs[index].state = JobState::Blocked;
                self.view.jobs[index].error = Some("workers.maxParallel is zero.".into());
                continue;
            }
            if let Some(p) = job.task.after {
                match self.view.jobs[p as usize].state {
                    JobState::Done => {}
                    JobState::Failed | JobState::Blocked | JobState::Cancelled => {
                        self.view.jobs[index].state = JobState::Blocked;
                        continue;
                    }
                    _ => continue,
                }
            }
            self.view.jobs[index].state = JobState::Running;
            return Some(index);
        }
        if running == 0 {
            self.view.state = if self.view.jobs.iter().all(|j| j.state == JobState::Done) {
                QueueState::Finished
            } else {
                QueueState::Blocked
            };
        }
        None
    }
}

pub(crate) type Permit = Arc<dyn Fn() -> bool + Send + Sync>;

pub(crate) struct Dispatch<'a> {
    pub settings: &'a harness_contracts::Settings,
    pub plan_revision: Option<u64>,
    queue: &'a Arc<Queue>,
    token: &'a str,
    hub: &'a RunHub,
    index: usize,
}

impl Dispatch<'_> {
    pub fn permit(&self, stopped: Arc<AtomicBool>) -> Permit {
        self.queue.permit(self.token, self.hub, stopped)
    }

    pub fn register(&self, id: &str) {
        let mut state = self.queue.lock();
        if state.view.token == self.token && state.view.state == QueueState::Running {
            state.view.jobs[self.index].worker = Some(id.to_owned());
        }
    }
}

pub struct Queue(Mutex<State>);

impl Queue {
    pub(crate) fn new(max_parallel: u32) -> Self {
        Self(Mutex::new(State::new(max_parallel)))
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    pub fn check_session_change(&self) -> Result<(), String> {
        self.with_session_check(|ready| ready)
    }

    pub(crate) fn with_session_check<T>(&self, check: impl FnOnce(Result<(), String>) -> T) -> T {
        let state = self.lock();
        let ready = if state.view.state == QueueState::Running {
            Err("Wait for the work queue to finish or revoke it first.".into())
        } else {
            state.check_decisions()
        };
        check(ready)
    }

    pub fn active(&self) -> bool {
        self.lock().view.state == QueueState::Running
    }
    pub fn current_view(&self, workers: &Workers, hub: &RunHub) -> Result<QueueView, String> {
        let mut view = self.view(hub);
        view.max_parallel = workers.effective_settings()?.workers.max_parallel;
        Ok(view)
    }
    pub fn view(&self, hub: &RunHub) -> QueueView {
        let mut state = self.lock();
        let run = hub.queue_run();
        if state.view.state != QueueState::Running && state.form_run != run {
            state.form_run = run;
            state.view.token = token();
        }
        state.view.clone()
    }
    pub(crate) fn shutdown(&self, workers: &Workers) {
        let mut state = self.lock();
        state.closed = true;
        state.stop(QueueState::Revoked, |id| workers.stop_or_finished(id).ok());
    }

    pub fn revoke(&self, workers: &Workers, expected: Option<&str>) -> Result<(), String> {
        let mut state = self.lock();
        if expected.is_some_and(|value| value != state.view.token) {
            return Err("Queue changed. Refresh first.".into());
        }
        state.stop(QueueState::Revoked, |id| workers.stop_or_finished(id).ok());
        Ok(())
    }

    pub fn decline_builder(&self, token: &str, worker: &str) -> Result<QueueView, String> {
        let mut state = self.lock();
        state.pending_builder(token, worker)?.state = JobState::Declined;
        state.view.message = format!("Declined {worker}. No changes applied.");
        Ok(state.view.clone())
    }

    pub fn accept_builder(
        &self,
        token: &str,
        worker: &str,
        workers: &Workers,
        hub: &RunHub,
    ) -> Result<QueueView, String> {
        let mut state = self.lock();
        let current = hub
            .queue_run()
            .ok_or("Resume the original run before applying changes.")?;
        if state.run.as_ref().map(|run| &run.0) != Some(&current.0) {
            return Err("This builder belongs to another run.".into());
        }
        let job = state.pending_builder(token, worker)?;
        let files = workers.accept(worker, true)?;
        job.state = JobState::Accepted;
        state.view.message = format!("Applied {worker} changes to {} files.", files.len());
        Ok(state.view.clone())
    }

    pub fn start(
        self: &Arc<Self>,
        action: QueueAction,
        workers: Workers,
        hub: RunHub,
    ) -> Result<(QueueView, tokio::task::JoinHandle<()>), String> {
        let max_parallel = workers.effective_settings()?.workers.max_parallel;
        let mut state = self.lock();
        let Some(run) = hub.queue_run() else {
            return Err("Start a run and resume the thread before queuing work.".into());
        };
        state.view.max_parallel = max_parallel;
        state.approve(action, crate::clock::now_millis(), Some(run))?;
        let view = state.view.clone();
        let plan = hub.plan_approval();
        let token = view.token.clone();
        let queue = Arc::clone(self);
        let finished = tokio::spawn(async move {
            queue.drive(token, workers, hub, plan).await;
        });
        Ok((view, finished))
    }

    fn permit(self: &Arc<Self>, token: &str, hub: &RunHub, stopped: Arc<AtomicBool>) -> Permit {
        let queue = Arc::downgrade(self);
        let token = token.to_owned();
        let hub = hub.clone();
        Arc::new(move || {
            queue.upgrade().is_some_and(|queue| {
                let state = queue.lock();
                state.view.state == QueueState::Running
                    && state.view.token == token
                    && crate::clock::now_millis() < state.deadline
                    && hub.queue_run() == state.run
                    && !stopped.load(Ordering::Acquire)
            })
        })
    }

    async fn drive(
        self: &Arc<Self>,
        token: String,
        workers: Workers,
        hub: RunHub,
        plan: PlanApproval,
    ) {
        let mut changes = hub.queue_changes();
        loop {
            let settings = workers.effective_settings();
            let action = {
                let mut state = self.lock();
                if state.view.token != token || state.view.state != QueueState::Running {
                    return;
                }
                let now = crate::clock::now_millis();
                if now >= state.deadline || hub.queue_run() != state.run {
                    let reason = if now >= state.deadline {
                        QueueState::Expired
                    } else {
                        QueueState::Revoked
                    };
                    state.stop(reason, |id| workers.stop_or_finished(id).ok());
                    return;
                }
                let results = workers.all();
                for job in &mut state.view.jobs {
                    if job.state != JobState::Running {
                        continue;
                    }
                    let Some(id) = &job.worker else {
                        continue;
                    };
                    match results.iter().find(|w| &w.id == id).map(|w| w.state) {
                        Some(WorkerState::Done) => job.state = JobState::Done,
                        Some(WorkerState::Running | WorkerState::Queued) => {}
                        _ => job.state = JobState::Failed,
                    }
                }
                if let Ok(current) = &settings {
                    state.view.max_parallel = current.workers.max_parallel;
                }
                if let Some(index) = state.next(now) {
                    Ok((index, state.view.jobs[index].task.clone()))
                } else {
                    let ids = state
                        .view
                        .jobs
                        .iter()
                        .filter(|j| j.state == JobState::Running)
                        .filter_map(|j| j.worker.clone())
                        .collect::<Vec<_>>();
                    Err((ids, state.deadline.saturating_sub(now)))
                }
            };
            let (ids, remaining) = match action {
                Err(wait) => wait,
                Ok((index, task)) => {
                    let role = task.role.name();
                    let started = match (settings, plan.for_role(role)) {
                        (Err(reason), _) => Err(reason),
                        (_, Err(reason)) => Err(reason.into()),
                        (Ok(settings), Ok(plan_revision)) => workers.delegate_scoped(
                            role,
                            &task.brief,
                            Some(task.brief.clone()),
                            Some(crate::workers::TaskGroup::label(format!("Queue {token}"))),
                            Selection::Task(Default::default()),
                            Some(Dispatch {
                                plan_revision,
                                settings: &settings,
                                queue: self,
                                token: &token,
                                hub: &hub,
                                index,
                            }),
                        ),
                    };
                    if let Err(error) = started {
                        let mut state = self.lock();
                        if state.view.token == token && state.view.state == QueueState::Running {
                            let job = &mut state.view.jobs[index];
                            job.state = JobState::Failed;
                            job.error = Some(error);
                        }
                    }
                    continue;
                }
            };
            if ids.is_empty() {
                return;
            }
            tokio::select! {
                _ = changes.changed() => {},
                _ = workers.wait_until(&ids, Duration::from_millis(remaining), |statuses| {
                    statuses.iter().any(|s| s.as_ref().map_or(true, |w| w.state.finished()))
                }) => {},
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::QueueTask;

    fn start(state: &State) -> QueueAction {
        let task = |after| QueueTask {
            role: Role::Reader,
            brief: "Review project".into(),
            after,
        };
        QueueAction::Start {
            token: state.view.token.clone(),
            minutes: 1,
            parallel: 1,
            tasks: vec![task(None), task(Some(0)), task(None)],
        }
    }

    #[test]
    fn revocation_preserves_finished_builders_before_the_next_queue_update() {
        for reason in [QueueState::Revoked, QueueState::Expired] {
            let queue = Queue::new(1);
            let mut state = queue.lock();
            let action = start(&state);
            state.approve(action, 0, None).unwrap();
            assert_eq!(state.next(0), Some(0));
            state.view.jobs[0].task.role = Role::Builder;
            state.view.jobs[0].worker = Some("w1".into());
            state.stop(reason, |id| {
                assert_eq!(id, "w1");
                Some(WorkerState::Done)
            });
            let token = state.view.token.clone();
            assert_eq!(state.view.jobs[0].state, JobState::Done);
            assert_eq!(state.view.jobs[1].state, JobState::Cancelled);
            drop(state);
            assert!(queue.check_session_change().is_err());
            queue.decline_builder(&token, "w1").unwrap();
            queue.check_session_change().unwrap();
        }
    }

    #[test]
    fn replacement_waits_for_each_pending_builder_decision() {
        let queue = Queue::new(1);
        let mut state = queue.lock();
        let initial = start(&state);
        state.approve(initial, 0, None).unwrap();
        state.view.state = QueueState::Finished;
        for (i, job) in state.view.jobs.iter_mut().enumerate() {
            job.task.role = Role::Builder;
            job.state = JobState::Done;
            job.worker = Some(format!("w{i}"));
        }
        let action = start(&state);
        let token = state.view.token.clone();
        drop(state);
        assert!(queue.decline_builder("old", "w0").is_err());
        for id in ["w0", "w1", "w2"] {
            assert!(queue.lock().approve(action.clone(), 1, None).is_err());
            let view = queue.decline_builder(&token, id).unwrap();
            assert_eq!(view.token, token);
            assert!(queue.decline_builder(&token, id).is_err());
        }
        queue.lock().approve(action, 2, None).unwrap();
    }

    #[test]
    fn current_limit_can_narrow_but_never_expand_an_approved_queue() {
        let mut state = State::new(2);
        let mut action = start(&state);
        if let QueueAction::Start { parallel, .. } = &mut action {
            *parallel = 2;
        }
        state.approve(action, 0, None).unwrap();
        assert_eq!(state.next(0), Some(0));
        state.view.max_parallel = 1;
        assert_eq!(state.next(1), None);
        state.view.max_parallel = 3;
        assert_eq!(state.next(2), Some(2));
        state.view.jobs[1].task.after = None;
        assert_eq!(state.next(3), None);
        state.view.jobs[0].state = JobState::Done;
        state.view.jobs[2].state = JobState::Done;
        state.view.max_parallel = 0;
        assert_eq!(state.next(4), None);
        assert_eq!(state.view.state, QueueState::Blocked);
    }

    #[test]
    fn replay_expiry_limits_revoke_and_dependencies() {
        let mut state = State::new(1);
        let action = start(&state);
        state.approve(action.clone(), 0, None).unwrap();
        assert!(state.approve(action.clone(), 0, None).is_err());
        assert_eq!(state.next(0), Some(0));
        assert_eq!(state.next(1), None);
        state.view.jobs[0].state = JobState::Failed;
        assert_eq!(state.next(2), Some(2));
        assert_eq!(state.view.jobs[1].state, JobState::Blocked);
        state.view.jobs[2].worker = Some("w2".into());
        state.stop(QueueState::Revoked, |id| {
            assert_eq!(id, "w2");
            Some(WorkerState::Running)
        });
        assert_eq!(state.view.jobs[2].state, JobState::Cancelled);
        assert_eq!(state.next(3), None);
        assert!(state.approve(action.clone(), 4, None).is_err());
        let mut restarted = State::new(1);
        assert!(restarted.approve(action, 5, None).is_err());
        assert_eq!(restarted.next(6), None);
        restarted.approve(start(&restarted), 0, None).unwrap();
        assert_eq!(restarted.next(60_000), None);
        restarted.stop(QueueState::Expired, |_| unreachable!());
        assert_eq!(restarted.next(0), None);
    }

    #[test]
    fn invalid_role_concurrency_and_forward_edges_are_refused() {
        let mut state = State::new(1);
        for case in 0..3 {
            let mut action = start(&state);
            if let QueueAction::Start {
                tasks, parallel, ..
            } = &mut action
            {
                match case {
                    0 => tasks[0].role = Role::Reviewer,
                    1 => *parallel = 2,
                    _ => tasks[0].after = Some(1),
                }
            }
            assert!(state.approve(action, 0, None).is_err());
            assert_eq!(state.next(1), None);
        }
    }
}
