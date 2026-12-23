//! Builds the thread view from the ledger, so the UI renders and never works state out itself.

use harness_contracts::{
    ContextUse, Decision, FileDiff, FollowUp, LedgerEntry, MediaGroup, MediaSettings, PlanStep,
    RepeatedFailure, Role, RunState, StepStatus, SubagentRow, SubagentStatus, ThreadEvent,
    ThreadItem, ThreadMeta, ThreadView, WorkerRow, WorkerState,
};

/// A transcript being folded: the items and the tokens spent.
#[derive(Default)]
struct Fold {
    items: Vec<ThreadItem>,
    progress: bool,
    relays: Vec<String>,
    subagents: Vec<SubagentRow>,
    input_tokens: u64,
    output_tokens: u64,
    /// Spec 70: the open turn's start and spend, and each ended turn's in order.
    turn_start: Option<String>,
    turn_tokens: (u64, u64),
    turn_stats: std::collections::VecDeque<TurnStats>,
}

/// Spec 70: how long a turn ran and what it spent.
#[derive(Default, Clone, Copy)]
struct TurnStats {
    seconds: Option<u64>,
    input_tokens: u64,
    output_tokens: u64,
}

/// Spec 45: steps that go into an activity line rather than standing alone.
fn is_step(item: &ThreadItem) -> bool {
    match item {
        ThreadItem::Tool { .. } | ThreadItem::HarnessTool { .. } | ThreadItem::Thought { .. } => {
            true
        }
        ThreadItem::Gate { decision, .. } => *decision != Decision::Refused,
        _ => false,
    }
}

mod transcript;
pub use transcript::answer_previews;
mod summary;
use summary::{count, summary};
mod turn;
use turn::fold_turn;

impl Fold {
    /// Adds an item, folding steps into the activity line they follow.
    fn push(&mut self, item: ThreadItem) {
        if is_step(&item) {
            if let Some(ThreadItem::Activity { steps, .. }) = self.items.last_mut() {
                steps.push(item);
                return;
            }
            self.items.push(ThreadItem::Activity {
                summary: String::new(),
                steps: vec![item],
            });
        } else {
            self.items.push(item);
        }
    }

    /// The items with each activity line's summary written and each finished turn folded.
    fn finish(mut self) -> Self {
        for item in &mut self.items {
            if let ThreadItem::Activity {
                summary: text,
                steps,
            } = item
            {
                *text = summary(steps);
            }
        }
        let mut items = Vec::new();
        let mut turn = Vec::new();
        for item in std::mem::take(&mut self.items) {
            match item {
                // Spec 73: a message sent into the running turn stays in that turn.
                ThreadItem::User { steered: false, .. } => {
                    items.append(&mut turn);
                    items.push(item);
                }
                ThreadItem::TurnEnded { .. } => {
                    let stats = self.turn_stats.pop_front().unwrap_or_default();
                    items.extend(fold_turn(std::mem::take(&mut turn), stats));
                    items.push(item);
                }
                other => turn.push(other),
            }
        }
        items.append(&mut turn);
        self.items = turn::unique_media(items);
        self
    }
}

mod work;
use work::{Worker, worker};

pub fn thread_view(
    meta: ThreadMeta,
    entries: &[LedgerEntry],
    mut run: RunState,
    turn_running: bool,
) -> ThreadView {
    let mut main = Fold::default();
    let mut workers: Vec<Worker> = Vec::new();
    let mut turn_started_at: Option<String> = None;
    let mut context: Option<ContextUse> = None;
    for entry in entries {
        match entry.event.clone() {
            ThreadEvent::WorkerQueued {
                routing_reason,
                worker: id,
                role,
                provider,
                title,
                group,
                ..
            } => {
                let mut known = Worker::new(id, role, provider);
                known.row.routing_reason = routing_reason;
                known.row.title = title;
                known.row.group = group;
                workers.push(known);
            }
            ThreadEvent::WorkerStarted {
                worker: id,
                role,
                provider,
                model,
                model_set,
            } => {
                let known = worker(&mut workers, &id);
                known.row.role = role;
                if known.row.provider != provider {
                    known.row.routing_reason = None;
                }
                known.row.provider = provider;
                known.row.model = model;
                known.row.model_set = model_set;
                known.row.state = WorkerState::Running;
            }
            ThreadEvent::WorkerFinished {
                worker: id,
                state,
                report,
                files,
            } => {
                let known = worker(&mut workers, &id);
                known.row.state = state;
                known.row.report = Some(report);
                known.row.files = files;
            }
            event => match &entry.worker {
                Some(id) => worker(&mut workers, id).fold.take(event, &entry.at),
                None => {
                    match &event {
                        ThreadEvent::UserMessage { .. } => {
                            turn_started_at = Some(entry.at.clone());
                        }
                        ThreadEvent::TurnEnded { .. } => turn_started_at = None,
                        ThreadEvent::Context { used, size } => {
                            context = Some(ContextUse {
                                used: *used,
                                size: *size,
                            });
                        }
                        // A fresh session starts with an empty context.
                        ThreadEvent::Compacted { .. } | ThreadEvent::MainAgentChanged { .. } => {
                            context = None;
                        }
                        _ => {}
                    }
                    main.take(event, &entry.at);
                }
            },
        }
    }
    let work = crate::graph::work(entries, run.plan_revision);
    let workers: Vec<WorkerRow> = workers
        .into_iter()
        .map(|Worker { mut row, fold }| {
            let fold = fold.finish();
            if row.state == WorkerState::Running {
                row.now = current_step(&fold.items).or_else(|| latest_words(&fold.items));
            }
            row.previous_attempt =
                (row.state.finished() && work.previous.contains(row.id.as_str())).then_some(true);
            row.items = fold.items;
            row.input_tokens = fold.input_tokens;
            row.output_tokens = fold.output_tokens;
            row
        })
        .collect();
    for item in &mut main.items {
        if let ThreadItem::Aside { worker, answer, .. } = item
            && let Some(status) = workers.iter().find(|row| row.id == *worker)
        {
            *answer = status.report.clone();
        }
    }
    let plan = crate::run_gate::PlanReplay::read(entries, run.plan_revision);
    let question_lost = main
        .items
        .iter()
        .rev()
        .take_while(|item| !matches!(item, ThreadItem::User { .. }))
        .any(crate::session::cards::expired);
    main.items
        .retain(|item| crate::session::cards::visible(item, plan.pending, turn_running));
    if let Some(project) = &meta.project {
        crate::run_gate::restore_block(std::path::Path::new(project), &mut run);
    }
    if let Some(block) = &mut run.blocked {
        static PULL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
            regex::Regex::new(r"https://github\.com/[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+/pull/[0-9]+\b")
                .unwrap()
        });
        block.pull_request = entries
            .iter()
            .rev()
            .take_while(|entry| !matches!(entry.event, ThreadEvent::RunEnded { .. }))
            .find_map(|entry| match (&entry.worker, &entry.event) {
                (None, ThreadEvent::AgentMessage { text }) => {
                    PULL.find_iter(text).last().map(|m| m.as_str().to_owned())
                }
                _ => None,
            });
        if let Some(worker) = workers
            .iter()
            .rev()
            .find(|w| w.role == Role::Reviewer && Some(&w.id) == block.worker.as_ref())
        {
            block.review_state = Some(worker.state);
            if worker.state == WorkerState::Done
                && worker
                    .report
                    .as_deref()
                    .is_none_or(|text| text.trim().is_empty())
            {
                block.review_state = Some(WorkerState::Failed);
                block.reason = "The reviewer did not return a report.".into();
            } else if worker.state == WorkerState::Done {
                let report = worker.report.as_deref().unwrap_or_default();
                if run.review_worker.is_none()
                    && run.phase == harness_contracts::RunPhase::Begun
                    && block.needs_review
                    && run.user_paused != Some(true)
                    && !run.paused
                    && crate::review::action(report) == crate::review::ReviewAction::Fix
                {
                    block.refresh_review = Some(true);
                    block.reason =
                        "The previous review needs a fresh check of the current scope.".into();
                } else {
                    block.reason = report.to_owned();
                }
                run.quality_issue = Some(block.reason.clone());
            } else if matches!(worker.state, WorkerState::Failed | WorkerState::Stopped) {
                block.reason = worker
                    .report
                    .clone()
                    .unwrap_or_else(|| "The review did not finish.".into());
            }
        }
        main.items.retain(|item| !matches!(item, ThreadItem::Gate {rule, decision: Decision::Refused, reason,..} if rule == "turn-end" && reason.contains("is not verified.")));
    }
    let main = main.finish();
    let interrupted = !turn_running && crate::sidebar::interrupted(entries);
    ThreadView {
        uncertain: None,
        question_lost: (interrupted && question_lost).then_some(true),
        isolated_worktree: meta
            .project
            .as_deref()
            .and_then(|path| crate::worktree::thread_root(std::path::Path::new(path)))
            .is_some(),
        undo_builder: None,
        meta,
        now: turn_started_at
            .as_ref()
            .and_then(|_| current_step(&main.items)),
        items: main.items,
        plan: work
            .steps(&plan)
            .map(|(text, status)| PlanStep {
                text: text.to_owned(),
                status: StepStatus::from_acp(status),
            })
            .collect(),
        graph: work.nodes,
        subagents: main.subagents,
        workers,
        run,
        turn_running,
        queued: Vec::new(),
        queue_revision: 0,
        waits_for: None,
        render_max_height: MediaSettings::default().render_max_height,
        history_page_size: harness_contracts::ThreadsSettings::default().history_page_size,
        thumbnails: MediaSettings::default().thumbnails,
        input_tokens: main.input_tokens,
        output_tokens: main.output_tokens,
        live: None,
        turn_started_at,
        table_rows: MediaSettings::default().table_rows,
        paste_as_file_lines: MediaSettings::default().paste_as_file_lines,
        context,
        interrupted,
        last_activity_at: entries.last().map(|entry| entry.at.clone()),
        stalled: false,
        repeated_failure: None,
        follow_up: FollowUp::default(),
    }
}

mod activity;
use activity::{current_step, latest_words};
mod warnings;
pub use warnings::{mark_repeated_failures, mark_stalled};

#[cfg(test)]
mod tests;
