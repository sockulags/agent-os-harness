use crate::run_gate::RunHub;
use crate::workers::{Pick, Workers};
use harness_contracts::{
    JobState, QueueAction, QueueJob, QueueState, QueueView, Role, WorkerState,
};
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
    view: QueueView,
    parallel: usize,
    deadline: u64,
    run: Option<String>,
}

impl State {
    fn new(max_parallel: u32) -> Self {
        Self {
            view: QueueView {
                token: token(),
                state: QueueState::Idle,
                jobs: vec![],
                max_parallel,
                message: String::new(),
            },
            parallel: 0,
            deadline: 0,
            run: None,
        }
    }

    fn approve(
        &mut self,
        action: QueueAction,
        now: u64,
        run: Option<String>,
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
        if expected != self.view.token || self.view.state == QueueState::Running {
            return Err("Queue changed. Refresh first.".into());
        }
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

    fn stop(&mut self, reason: QueueState) -> Vec<String> {
        if self.view.state != QueueState::Running {
            return vec![];
        }
        self.view.state = reason;
        let mut ids = Vec::new();
        for job in &mut self.view.jobs {
            if matches!(job.state, JobState::Running | JobState::Waiting) {
                if let Some(id) = &job.worker {
                    ids.push(id.clone());
                }
                job.state = JobState::Cancelled;
            }
        }
        ids
    }

    fn next(&mut self, now: u64) -> Option<usize> {
        if self.view.state != QueueState::Running
            || now >= self.deadline
            || self
                .view
                .jobs
                .iter()
                .filter(|j| j.state == JobState::Running)
                .count()
                >= self.parallel
        {
            return None;
        }
        for index in 0..self.view.jobs.len() {
            let job = &self.view.jobs[index];
            if job.state != JobState::Waiting {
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
        if !self.view.jobs.iter().any(|j| j.state == JobState::Running) {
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

pub struct Queue(Mutex<State>);

impl Queue {
    pub fn new(max_parallel: u32) -> Self {
        Self(Mutex::new(State::new(max_parallel)))
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    pub fn active(&self) -> bool {
        self.lock().view.state == QueueState::Running
    }
    pub fn view(&self) -> QueueView {
        self.lock().view.clone()
    }
    pub fn revoke(&self, workers: &Workers, expected: Option<&str>) -> Result<(), String> {
        let mut state = self.lock();
        if expected.is_some_and(|value| value != state.view.token) {
            return Err("Queue changed. Refresh first.".into());
        }
        for id in state.stop(QueueState::Revoked) {
            let _ = workers.stop(&id);
        }
        Ok(())
    }

    pub fn start(
        self: &Arc<Self>,
        action: QueueAction,
        workers: Workers,
        hub: RunHub,
    ) -> Result<(QueueView, tokio::task::JoinHandle<()>), String> {
        let run = hub.state();
        if run.phase != harness_contracts::RunPhase::Begun || hub.on_hold() {
            return Err("Start a run and resume the thread before queuing work.".into());
        }
        let mut state = self.lock();
        state.view.max_parallel = workers.settings().workers.max_parallel;
        state.approve(action, crate::clock::now_millis(), run.run)?;
        let view = state.view.clone();
        let token = view.token.clone();
        let queue = Arc::clone(self);
        let finished = tokio::spawn(async move {
            queue.drive(token, workers, hub).await;
        });
        Ok((view, finished))
    }

    fn permit(self: &Arc<Self>, token: &str, hub: &RunHub) -> Permit {
        let queue = Arc::downgrade(self);
        let token = token.to_owned();
        let hub = hub.clone();
        Arc::new(move || {
            queue.upgrade().is_some_and(|queue| {
                let state = queue.lock();
                let run = hub.state();
                state.view.state == QueueState::Running
                    && state.view.token == token
                    && crate::clock::now_millis() < state.deadline
                    && !hub.on_hold()
                    && run.phase == harness_contracts::RunPhase::Begun
                    && run.run == state.run
            })
        })
    }

    async fn drive(self: &Arc<Self>, token: String, workers: Workers, hub: RunHub) {
        loop {
            let action = {
                let mut state = self.lock();
                if state.view.token != token || state.view.state != QueueState::Running {
                    return;
                }
                let now = crate::clock::now_millis();
                let run = hub.state();
                if now >= state.deadline
                    || run.run != state.run
                    || run.phase != harness_contracts::RunPhase::Begun
                    || hub.on_hold()
                {
                    let reason = if now >= state.deadline {
                        QueueState::Expired
                    } else {
                        QueueState::Revoked
                    };
                    for id in state.stop(reason) {
                        let _ = workers.stop(&id);
                    }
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
                    let started = match hub.plan_refusal(role) {
                        Some(reason) => Err(reason.into()),
                        None => workers.delegate_scoped(
                            role,
                            &task.brief,
                            Some(task.brief.clone()),
                            Some(format!("Queue {token}")),
                            Pick::default(),
                            Some(self.permit(&token, &hub)),
                        ),
                    };
                    let mut state = self.lock();
                    if state.view.token != token
                        || state.view.state != QueueState::Running
                        || crate::clock::now_millis() >= state.deadline
                    {
                        if let Ok(worker) = started {
                            let _ = workers.stop(&worker.id);
                        }
                        continue;
                    }
                    let job = &mut state.view.jobs[index];
                    match started {
                        Ok(worker) => job.worker = Some(worker.id),
                        Err(error) => {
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
            workers
                .wait_until(&ids, Duration::from_millis(remaining), |statuses| {
                    statuses
                        .iter()
                        .any(|s| s.as_ref().map_or(true, |w| w.state.finished()))
                })
                .await;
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
        assert_eq!(state.stop(QueueState::Revoked), ["w2"]);
        assert_eq!(state.next(3), None);
        assert!(state.approve(action.clone(), 4, None).is_err());
        let mut restarted = State::new(1);
        assert!(restarted.approve(action, 5, None).is_err());
        assert_eq!(restarted.next(6), None);
        restarted.approve(start(&restarted), 0, None).unwrap();
        assert_eq!(restarted.next(60_000), None);
        restarted.stop(QueueState::Expired);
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
