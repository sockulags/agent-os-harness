//! Builds the thread view from the ledger, so the UI renders and never works state out itself.

use harness_contracts::{
    ContextUse, Decision, FileDiff, FollowUp, LedgerEntry, MediaGroup, MediaSettings, PlanStep,
    RepeatedFailure, Role, RunState, StepStatus, SubagentRow, ThreadEvent, ThreadItem, ThreadMeta,
    ThreadView, WorkerRow, WorkerState,
};

/// A transcript being folded: the items and the tokens spent.
#[derive(Default)]
struct Fold {
    items: Vec<ThreadItem>,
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

fn count(number: usize, one: &str, many: &str) -> Option<String> {
    match number {
        0 => None,
        1 => Some(one.to_owned()),
        _ => Some(many.replace('#', &number.to_string())),
    }
}

/// Spec 45: Harness calls by name, in first-call order, "delegate ×2 · wait_workers".
fn harness_tools(steps: &[ThreadItem]) -> Option<String> {
    let mut named: Vec<(&str, usize)> = Vec::new();
    for step in steps {
        if let ThreadItem::HarnessTool { tool, .. } = step {
            match named.iter_mut().find(|(name, _)| name == tool) {
                Some((_, calls)) => *calls += 1,
                None => named.push((tool, 1)),
            }
        }
    }
    if named.is_empty() {
        return None;
    }
    let names: Vec<String> = named
        .into_iter()
        .map(|(name, calls)| match calls {
            1 => name.to_owned(),
            _ => format!("{name} ×{calls}"),
        })
        .collect();
    Some(names.join(" · "))
}

/// "read 3 files · 2 edits · ran 1 command": what an activity line says.
fn summary(steps: &[ThreadItem]) -> String {
    let tools = |kinds: &[&str]| {
        steps
            .iter()
            .filter(|step| matches!(step, ThreadItem::Tool { kind, .. } if kinds.contains(&kind.as_str())))
            .count()
    };
    let known = [
        "read", "edit", "delete", "move", "execute", "search", "fetch",
    ];
    let other = steps
        .iter()
        .filter(
            |step| matches!(step, ThreadItem::Tool { kind, .. } if !known.contains(&kind.as_str())),
        )
        .count();
    let harness = harness_tools(steps);
    let thoughts = steps
        .iter()
        .filter(|step| matches!(step, ThreadItem::Thought { .. }))
        .count();
    let parts: Vec<String> = [
        count(tools(&["read"]), "read 1 file", "read # files"),
        count(tools(&["edit", "delete", "move"]), "1 edit", "# edits"),
        count(tools(&["execute"]), "ran 1 command", "ran # commands"),
        count(tools(&["search"]), "1 search", "# searches"),
        count(tools(&["fetch"]), "1 fetch", "# fetches"),
        count(other, "1 other step", "# other steps"),
        harness,
        count(thoughts, "thought", "thought # times"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if parts.is_empty() {
        "checked by the gate".to_owned()
    } else {
        parts.join(" · ")
    }
}

/// Spec 45 rev 6: a finished turn keeps its last message, open cards, errors and settings in
/// view; the rest goes under one line.
fn fold_turn(turn: Vec<ThreadItem>, stats: TurnStats) -> Vec<ThreadItem> {
    let last = turn
        .iter()
        .rposition(|item| matches!(item, ThreadItem::Agent { .. }));
    let mut folded = Vec::new();
    let mut kept = Vec::new();
    let mut reply = None;
    for (index, item) in turn.into_iter().enumerate() {
        match item {
            _ if Some(index) == last => reply = Some(item),
            ThreadItem::Card { answer: None, .. }
            | ThreadItem::User { steered: true, .. }
            | ThreadItem::Error { .. }
            | ThreadItem::Render { .. }
            | ThreadItem::Setting { .. } => kept.push(item),
            other => folded.push(other),
        }
    }
    // Spec 75: what the turn showed stays in view under its reply, not inside the fold.
    let mut shown: Vec<MediaGroup> = Vec::new();
    for item in &mut folded {
        if let ThreadItem::Agent { media, .. } = item {
            shown.append(media);
        }
    }
    folded.retain(|item| !matches!(item, ThreadItem::Agent { text, .. } if text.is_empty()));
    if let Some(ThreadItem::Agent { media, .. }) = &mut reply
        && !shown.is_empty()
    {
        shown.append(media);
        *media = shown;
    }
    let mut items = Vec::new();
    if !folded.is_empty() {
        items.push(ThreadItem::Turn {
            summary: turn_summary(&folded),
            items: folded,
            seconds: stats.seconds,
            input_tokens: stats.input_tokens,
            output_tokens: stats.output_tokens,
        });
    }
    items.extend(kept);
    if let Some(ThreadItem::Agent { diffs, .. }) = &mut reply {
        *diffs = turn_diffs(&items);
    }
    items.extend(reply);
    items
}

/// Spec 68: the files a turn changed, one entry per file in first-change order.
fn turn_diffs(items: &[ThreadItem]) -> Vec<FileDiff> {
    let mut merged: Vec<FileDiff> = Vec::new();
    let steps = items.iter().flat_map(|item| match item {
        ThreadItem::Turn { items, .. } => items.iter().collect::<Vec<_>>(),
        other => vec![other],
    });
    let tools = steps.flat_map(|item| match item {
        ThreadItem::Activity { steps, .. } => steps.iter().collect::<Vec<_>>(),
        other => vec![other],
    });
    for tool in tools {
        let ThreadItem::Tool { diffs, .. } = tool else {
            continue;
        };
        for change in diffs {
            match merged.iter_mut().find(|known| known.path == change.path) {
                Some(known) => {
                    known.added += change.added;
                    known.removed += change.removed;
                    known.patch = format!("{}\n{}", known.patch, change.patch);
                }
                None => merged.push(change.clone()),
            }
        }
    }
    merged
}

/// What a folded turn's line says: its steps counted as an activity line does, plus refusals.
fn turn_summary(items: &[ThreadItem]) -> String {
    let steps: Vec<ThreadItem> = items
        .iter()
        .flat_map(|item| match item {
            ThreadItem::Activity { steps, .. } => steps.clone(),
            _ => Vec::new(),
        })
        .collect();
    let refused = items
        .iter()
        .filter(|item| {
            matches!(
                item,
                ThreadItem::Gate {
                    decision: Decision::Refused,
                    ..
                }
            )
        })
        .count();
    let parts: Vec<String> = [
        (!steps.is_empty()).then(|| summary(&steps)),
        count(refused, "1 refused", "# refused"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if parts.is_empty() {
        "worked".to_owned()
    } else {
        parts.join(" · ")
    }
}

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
        self.items = items;
        self
    }

    fn take(&mut self, event: ThreadEvent, at: &str) {
        let at = at.to_owned();
        let item = match event {
            ThreadEvent::UserMessage { text, attachments } => {
                self.turn_start = Some(at.clone());
                self.turn_tokens = (0, 0);
                ThreadItem::User {
                    text,
                    attachments,
                    at,
                    steered: false,
                }
            }
            ThreadEvent::Steered { text, attachments } => ThreadItem::User {
                text,
                attachments,
                at,
                steered: true,
            },
            ThreadEvent::AgentMessage { text } => ThreadItem::Agent {
                text,
                at,
                media: Vec::new(),
                diffs: Vec::new(),
            },
            ThreadEvent::Render { id, title, height } => ThreadItem::Render {
                id,
                title,
                height,
                at,
            },
            ThreadEvent::RenderLog { .. } => return,
            ThreadEvent::Media { groups } => {
                // Spec 75: media the agent showed before it wrote this turn's words stands on
                // its own rather than under an earlier turn's message.
                let last = self
                    .items
                    .iter_mut()
                    .rev()
                    .take_while(|item| !matches!(item, ThreadItem::User { .. }))
                    .find_map(|item| match item {
                        ThreadItem::Agent { media, .. } => Some(media),
                        _ => None,
                    });
                match last {
                    Some(media) => {
                        media.extend(groups);
                        return;
                    }
                    None => ThreadItem::Agent {
                        text: String::new(),
                        at,
                        media: groups,
                        diffs: Vec::new(),
                    },
                }
            }
            ThreadEvent::AgentThought { text } => ThreadItem::Thought { text },
            ThreadEvent::ToolCall {
                id,
                title,
                kind,
                status,
                diffs,
            } => {
                if let Some(helper) = self.subagents.iter_mut().find(|helper| helper.id == id) {
                    helper.status = StepStatus::from_acp(&status);
                }
                ThreadItem::Tool {
                    id,
                    title,
                    kind,
                    status,
                    diffs,
                }
            }
            ThreadEvent::Subagent { id, title } => {
                self.subagents.push(SubagentRow {
                    id,
                    title,
                    status: StepStatus::Pending,
                });
                return;
            }
            ThreadEvent::ToolCallUpdate {
                id,
                status,
                title,
                diffs,
            } => {
                if let (Some(helper), Some(status)) = (
                    self.subagents.iter_mut().find(|helper| helper.id == id),
                    &status,
                ) {
                    helper.status = StepStatus::from_acp(status);
                }
                let earlier = self
                    .items
                    .iter_mut()
                    .rev()
                    .flat_map(|item| match item {
                        ThreadItem::Activity { steps, .. } => steps.iter_mut().rev().collect(),
                        other => vec![other],
                    })
                    .find_map(|item| match item {
                        ThreadItem::Tool {
                            id: known,
                            title: known_title,
                            status: known_status,
                            diffs: known_diffs,
                            ..
                        } if *known == id => Some((known_title, known_status, known_diffs)),
                        _ => None,
                    });
                match earlier {
                    Some((known_title, known_status, known_diffs)) => {
                        if let Some(title) = title {
                            *known_title = title;
                        }
                        if let Some(status) = status {
                            *known_status = status;
                        }
                        // An update with content replaces the call's content (ACP).
                        if !diffs.is_empty() {
                            *known_diffs = diffs;
                        }
                        return;
                    }
                    None => ThreadItem::Tool {
                        id,
                        title: title.unwrap_or_default(),
                        kind: String::new(),
                        status: status.unwrap_or_default(),
                        diffs,
                    },
                }
            }
            ThreadEvent::Plan { .. } => return,
            ThreadEvent::Gate {
                decision: Decision::Blocked,
                ..
            } => return,
            ThreadEvent::Gate {
                rule,
                subject,
                decision,
                reason,
            } => ThreadItem::Gate {
                rule,
                subject,
                decision,
                reason,
            },
            ThreadEvent::ToolUse {
                tool,
                arguments,
                result,
            } => ThreadItem::HarnessTool {
                tool,
                arguments,
                result,
            },
            ThreadEvent::StageBegun {
                run,
                journey,
                stage,
            } => ThreadItem::Stage {
                run,
                journey,
                stage,
            },
            ThreadEvent::RunEnded { run } => ThreadItem::RunEnded { run },
            ThreadEvent::Card {
                id,
                question,
                options,
                recommended,
                steps,
                ..
            } => ThreadItem::Card {
                id,
                question,
                options,
                answer: None,
                dismissed: false,
                at: at.to_owned(),
                recommended,
                steps,
                auto: false,
            },
            ThreadEvent::CardAnswer {
                id,
                answer,
                auto: by_harness,
            } => {
                for item in self.items.iter_mut() {
                    if let ThreadItem::Card {
                        id: known,
                        answer: slot,
                        dismissed,
                        auto,
                        ..
                    } = item
                        && *known == id
                    {
                        *dismissed = crate::session::dismissed(&answer);
                        *slot = Some(answer.clone());
                        *auto = by_harness;
                    }
                }
                return;
            }
            ThreadEvent::Compacted { provider, auto } => ThreadItem::Compacted { provider, auto },
            ThreadEvent::TurnEnded { stop_reason } => {
                let millis = |time: &str| crate::clock::parse_utc_millis(time);
                let seconds = self
                    .turn_start
                    .take()
                    .and_then(|start| Some(millis(&at)?.saturating_sub(millis(&start)?) / 1000));
                let (input_tokens, output_tokens) = std::mem::take(&mut self.turn_tokens);
                self.turn_stats.push_back(TurnStats {
                    seconds,
                    input_tokens,
                    output_tokens,
                });
                ThreadItem::TurnEnded { stop_reason }
            }
            ThreadEvent::Usage {
                input_tokens,
                output_tokens,
            } => {
                self.input_tokens += input_tokens;
                self.output_tokens += output_tokens;
                self.turn_tokens.0 += input_tokens;
                self.turn_tokens.1 += output_tokens;
                return;
            }
            ThreadEvent::Error { message } => ThreadItem::Error { message },
            ThreadEvent::SettingChanged { change } => {
                if let Some(undone) = change.undoes {
                    for item in &mut self.items {
                        if let ThreadItem::Setting {
                            change: earlier,
                            undone_by,
                        } = item
                            && earlier.id == undone
                        {
                            *undone_by = Some(change.id);
                        }
                    }
                }
                ThreadItem::Setting {
                    change,
                    undone_by: None,
                }
            }
            ThreadEvent::MainAgentChanged { from, to } => ThreadItem::AgentChanged { from, to },
            ThreadEvent::SessionStarted { .. }
            | ThreadEvent::TaskLinks { .. }
            | ThreadEvent::Context { .. }
            | ThreadEvent::WorkerQueued { .. }
            | ThreadEvent::WorkerStarted { .. }
            | ThreadEvent::WorkerFinished { .. } => return,
        };
        self.push(item);
    }
}

/// A worker's row while the ledger is read.
struct Worker {
    row: WorkerRow,
    fold: Fold,
}

impl Worker {
    fn new(id: String, role: Role, provider: String) -> Self {
        Self {
            row: WorkerRow {
                can_restart: false,
                restart_provider: None,
                restart_models: Vec::new(),
                routing_reason: None,
                id,
                role,
                provider,
                title: None,
                group: None,
                model: None,
                model_set: false,
                state: WorkerState::Queued,
                report: None,
                files: Vec::new(),
                items: Vec::new(),
                now: None,
                input_tokens: 0,
                output_tokens: 0,
            },
            fold: Fold::default(),
        }
    }
}

/// Finds a worker's row, adding one when the ledger names a worker it never queued.
fn worker<'a>(workers: &'a mut Vec<Worker>, id: &str) -> &'a mut Worker {
    let index = match workers.iter().rposition(|known| known.row.id == id) {
        Some(index) => index,
        None => {
            workers.push(Worker::new(id.to_owned(), Role::Builder, String::new()));
            workers.len() - 1
        }
    };
    &mut workers[index]
}

pub fn thread_view(
    meta: ThreadMeta,
    entries: &[LedgerEntry],
    mut run: RunState,
    turn_running: bool,
) -> ThreadView {
    let mut main = Fold::default();
    let mut workers: Vec<Worker> = Vec::new();
    // Spec 69: set while the main agent's latest turn has not ended.
    let mut turn_started_at: Option<String> = None;
    // Spec 71: the latest turn ended on an error, which Try again rather than Continue answers.
    let mut turn_failed = false;
    // Spec 71: workers Harness closed when it stopped, since Lucas's latest message.
    let mut orphaned = false;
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
                orphaned |= report == crate::session::ORPHAN_REPORT;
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
                            turn_failed = false;
                            orphaned = false;
                        }
                        ThreadEvent::TurnEnded { .. } => turn_started_at = None,
                        ThreadEvent::Error { .. } => turn_failed = true,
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
    let workers: Vec<WorkerRow> = workers
        .into_iter()
        .map(|Worker { mut row, fold }| {
            let fold = fold.finish();
            if row.state == WorkerState::Running {
                row.now = current_step(&fold.items).or_else(|| latest_words(&fold.items));
            }
            row.items = fold.items;
            row.input_tokens = fold.input_tokens;
            row.output_tokens = fold.output_tokens;
            row
        })
        .collect();
    let plan = crate::run_gate::PlanReplay::read(entries, run.plan_revision);
    main.items.retain(|item| match item {
        ThreadItem::Card {
            id,
            steps,
            answer: None,
            ..
        } if !steps.is_empty() => plan.pending == Some(id.as_str()),
        _ => true,
    });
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
    let interrupted = !turn_running && ((turn_started_at.is_some() && !turn_failed) || orphaned);
    let now = turn_started_at
        .as_ref()
        .and_then(|_| current_step(&main.items));
    ThreadView {
        isolated_worktree: meta
            .project
            .as_deref()
            .and_then(|path| crate::worktree::thread_root(std::path::Path::new(path)))
            .is_some(),
        undo_builder: None,
        meta,
        items: main.items,
        plan: plan
            .steps()
            .map(|(text, status)| PlanStep {
                text: text.to_owned(),
                status: StepStatus::from_acp(status),
            })
            .collect(),
        graph: crate::graph::project(entries, run.plan_revision),
        subagents: main.subagents,
        workers,
        run,
        turn_running,
        queued: Vec::new(),
        render_max_height: MediaSettings::default().render_max_height,
        thumbnails: MediaSettings::default().thumbnails,
        input_tokens: main.input_tokens,
        output_tokens: main.output_tokens,
        live: None,
        now,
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

fn repeated_failure(
    items: &[ThreadItem],
    threshold: u32,
    worker: Option<&str>,
) -> Option<RepeatedFailure> {
    let mut previous = None;
    let mut count = 0u32;
    for item in items.iter().rev().flat_map(|item| match item {
        ThreadItem::Activity { steps, .. } => steps.iter().rev(),
        other => std::slice::from_ref(other).iter().rev(),
    }) {
        match item {
            ThreadItem::Tool {
                title,
                kind,
                status,
                ..
            } if status == "failed" => {
                if title.trim().is_empty() || previous.is_some_and(|key| key != (kind, title)) {
                    break;
                }
                previous = Some((kind, title));
                count = count.saturating_add(1);
            }
            ThreadItem::Tool { status, .. } if status == "completed" => break,
            ThreadItem::User { .. } | ThreadItem::Turn { .. } | ThreadItem::TurnEnded { .. } => {
                break;
            }
            _ => {}
        }
    }
    let (_, title) = previous?;
    (count >= threshold).then(|| RepeatedFailure {
        title: title.clone(),
        count,
        worker: worker.map(str::to_owned),
    })
}

pub fn mark_repeated_failures(view: &mut ThreadView, threshold: u32) {
    view.repeated_failure = None;
    if threshold == 0 {
        return;
    }
    if view.turn_running {
        view.repeated_failure = repeated_failure(&view.items, threshold, None);
    }
    if view.repeated_failure.is_none() {
        view.repeated_failure = view
            .workers
            .iter()
            .filter(|worker| worker.state == WorkerState::Running)
            .find_map(|worker| repeated_failure(&worker.items, threshold, Some(&worker.id)));
    }
}

/// Spec 71: a thread that runs (its turn or a worker) and has had no new line in the ledger
/// for `minutes` seems stuck. A question waiting for Lucas is his turn, not a stall.
pub fn mark_stalled(view: &mut ThreadView, now_ms: u64, minutes: u64) {
    let waits_for_lucas = |items: &[ThreadItem]| {
        items.iter().any(|item| match item {
            ThreadItem::Card { answer, .. } => answer.is_none(),
            ThreadItem::Turn { items, .. } => items
                .iter()
                .any(|item| matches!(item, ThreadItem::Card { answer: None, .. })),
            ThreadItem::Activity { steps, .. } => steps
                .iter()
                .any(|item| matches!(item, ThreadItem::Card { answer: None, .. })),
            _ => false,
        })
    };
    let running = view.turn_running
        || view
            .workers
            .iter()
            .any(|worker| worker.state == WorkerState::Running);
    let asking = waits_for_lucas(&view.items)
        || view
            .workers
            .iter()
            .any(|worker| waits_for_lucas(&worker.items));
    let quiet_since = view
        .last_activity_at
        .as_deref()
        .and_then(crate::clock::parse_utc_millis);
    view.stalled = minutes > 0
        && running
        && !asking
        && quiet_since.is_some_and(|since| now_ms.saturating_sub(since) >= minutes * 60_000);
}

/// Spec 70: the first line of a worker's latest message, when it is between steps.
fn latest_words(items: &[ThreadItem]) -> Option<String> {
    items.iter().rev().find_map(|item| match item {
        ThreadItem::Agent { text, .. } => text
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .map(|line| line.chars().take(120).collect()),
        _ => None,
    })
}

/// Spec 69: the step an unfinished turn is on, as the "working" line names it.
fn current_step(items: &[ThreadItem]) -> Option<String> {
    let ThreadItem::Activity { steps, .. } = items.last()? else {
        return None;
    };
    match steps.last()? {
        ThreadItem::Tool { title, .. } if !title.is_empty() => Some(title.clone()),
        ThreadItem::Tool { kind, .. } => Some(kind.clone()),
        ThreadItem::HarnessTool { tool, .. } => Some(tool.clone()),
        ThreadItem::Thought { .. } => Some("thinking".to_owned()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(seq: u64, event: ThreadEvent) -> LedgerEntry {
        LedgerEntry {
            seq,
            at: "2026-12-08T00:00:00.000Z".into(),
            worker: None,
            event,
        }
    }

    fn meta() -> ThreadMeta {
        ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        }
    }

    fn said(text: &str) -> ThreadEvent {
        ThreadEvent::UserMessage {
            text: text.into(),
            attachments: Vec::new(),
        }
    }

    #[test]
    fn spec_71_a_turn_harness_left_unfinished_is_interrupted() {
        let view = |entries: &[LedgerEntry], running| {
            thread_view(meta(), entries, RunState::default(), running).interrupted
        };
        let mut entries = vec![entry(1, said("fix it"))];
        assert!(view(&entries, false));
        assert!(!view(&entries, true), "a running turn is not interrupted");
        entries.push(entry(
            2,
            ThreadEvent::Error {
                message: "boom".into(),
            },
        ));
        assert!(!view(&entries, false), "an error offers Try again instead");

        let mut entries = vec![
            entry(1, said("fix it")),
            entry(
                2,
                ThreadEvent::TurnEnded {
                    stop_reason: "end_turn".into(),
                },
            ),
        ];
        assert!(!view(&entries, false));
        entries.push(entry(
            3,
            ThreadEvent::WorkerFinished {
                worker: "w1".into(),
                state: WorkerState::Stopped,
                report: crate::session::ORPHAN_REPORT.into(),
                files: Vec::new(),
            },
        ));
        assert!(view(&entries, false), "workers Harness closed count too");
        entries.push(entry(4, said("go on")));
        entries.push(entry(
            5,
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ));
        assert!(!view(&entries, false));
    }

    #[test]
    fn repeated_failures_are_local_to_an_actor_and_clear_on_progress() {
        let tool = |id: &str, status: &str| ThreadEvent::ToolCall {
            id: id.into(),
            title: "Check forms".into(),
            kind: "execute".into(),
            status: status.into(),
            diffs: vec![],
        };
        let mut events = vec![
            entry(1, said("go")),
            entry(2, tool("a", "failed")),
            entry(3, tool("b", "pending")),
            entry(
                4,
                ThreadEvent::ToolCallUpdate {
                    id: "b".into(),
                    status: Some("failed".into()),
                    title: None,
                    diffs: vec![],
                },
            ),
        ];
        let check = |entries: &[LedgerEntry], threshold| {
            let mut view = thread_view(meta(), entries, RunState::default(), true);
            mark_repeated_failures(&mut view, threshold);
            view.repeated_failure
        };
        assert_eq!(check(&events, 2).unwrap().count, 2);
        assert!(check(&events, 0).is_none());
        assert!(check(&events, 3).is_none());
        assert!(check(&[], 2).is_none());
        events.push(entry(5, tool("c", "completed")));
        assert!(check(&events, 2).is_none());
        events.push(entry(6, tool("d", "failed")));
        assert!(check(&events, 2).is_none());
        let mut view = thread_view(meta(), &events, RunState::default(), true);
        let mut worker = Worker::new("w2".into(), Role::Builder, "fake".into()).row;
        worker.state = WorkerState::Running;
        worker.items = thread_view(meta(), &events[..4], RunState::default(), true).items;
        view.workers.push(worker);
        mark_repeated_failures(&mut view, 2);
        assert_eq!(view.repeated_failure.unwrap().worker.as_deref(), Some("w2"));
    }

    #[test]
    fn spec_71_a_running_thread_with_nothing_new_for_a_while_seems_stuck() {
        let at = |seq, time: &str, event| LedgerEntry {
            seq,
            at: time.into(),
            worker: None,
            event,
        };
        let entries = vec![at(1, "2026-12-08T10:00:00.000Z", said("fix it"))];
        let ten = crate::clock::parse_utc_millis("2026-12-08T10:10:00.000Z").unwrap();
        let mut view = thread_view(meta(), &entries, RunState::default(), true);
        mark_stalled(&mut view, ten - 1, 10);
        assert!(!view.stalled);
        mark_stalled(&mut view, ten, 10);
        assert!(view.stalled);
        mark_stalled(&mut view, ten, 0);
        assert!(!view.stalled, "0 turns it off");

        let mut idle = thread_view(meta(), &entries, RunState::default(), false);
        mark_stalled(&mut idle, ten, 10);
        assert!(!idle.stalled, "a thread that does not run is not stuck");

        let mut asking = entries.clone();
        asking.push(at(
            2,
            "2026-12-08T10:00:01.000Z",
            ThreadEvent::Card {
                plan_revision: None,
                id: "c".into(),
                question: "Which?".into(),
                options: vec!["a".into(), "b".into()],
                recommended: Some("a".into()),
                steps: Vec::new(),
            },
        ));
        let mut view = thread_view(meta(), &asking, RunState::default(), true);
        mark_stalled(&mut view, ten + 60_000, 10);
        assert!(!view.stalled, "a question waits for Lucas");
        let card = view
            .items
            .iter()
            .find_map(|item| match item {
                ThreadItem::Card {
                    at, recommended, ..
                } => Some((at.clone(), recommended.clone())),
                ThreadItem::Activity { steps, .. } => steps.iter().find_map(|step| match step {
                    ThreadItem::Card {
                        at, recommended, ..
                    } => Some((at.clone(), recommended.clone())),
                    _ => None,
                }),
                _ => None,
            })
            .unwrap();
        assert_eq!(
            card,
            ("2026-12-08T10:00:01.000Z".to_owned(), Some("a".to_owned()))
        );
    }

    #[test]
    fn interrupted_proposal_hides_only_the_superseded_open_card() {
        let plan = |revision| ThreadEvent::Plan {
            plan_revision: Some(revision),
            entries: vec!["Build".into()],
            statuses: vec![],
        };
        let card = |id: &str, plan_revision: Option<u64>| ThreadEvent::Card {
            id: id.into(),
            question: id.into(),
            options: vec![],
            recommended: None,
            plan_revision,
            steps: if plan_revision.is_some() {
                vec!["Build".into()]
            } else {
                vec![]
            },
        };
        let mut entries = vec![
            entry(1, card("ordinary", None)),
            entry(2, plan(1)),
            entry(3, card("old", Some(1))),
            entry(
                4,
                ThreadEvent::TurnEnded {
                    stop_reason: "end_turn".into(),
                },
            ),
        ];
        let open = |entries: &[LedgerEntry], revision| {
            let run = RunState {
                plan_revision: revision,
                ..Default::default()
            };
            thread_view(meta(), entries, run, false)
                .items
                .into_iter()
                .filter_map(|item| match item {
                    ThreadItem::Card {
                        id, answer: None, ..
                    } => Some(id),
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(open(&entries, 1), ["ordinary", "old"]);
        entries.push(entry(5, plan(2)));
        assert_eq!(open(&entries, 1), ["ordinary"]);
        let row = crate::sidebar::row(meta(), &entries, 1, false, "");
        let decisions = row.decisions.unwrap();
        assert_eq!(decisions.len(), 1);
        assert_eq!(decisions[0].id, "ordinary");
        entries.push(entry(6, card("current", Some(2))));
        assert_eq!(open(&entries, 2), ["ordinary", "current"]);
        assert_eq!(open(&entries, 3), ["ordinary"]);
        let row = crate::sidebar::row(meta(), &entries, 3, false, "");
        let decisions = row.decisions.unwrap();
        assert_eq!(decisions.len(), 1);
        assert_eq!(decisions[0].id, "ordinary");
    }

    #[test]
    fn folds_tool_updates_and_joins_card_answers() {
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        };
        let entries = vec![
            entry(
                1,
                ThreadEvent::UserMessage {
                    text: "hi".into(),
                    attachments: Vec::new(),
                },
            ),
            entry(
                2,
                ThreadEvent::ToolCall {
                    id: "c1".into(),
                    title: "Read file".into(),
                    kind: "read".into(),
                    status: "pending".into(),
                    diffs: Vec::new(),
                },
            ),
            entry(
                3,
                ThreadEvent::ToolCallUpdate {
                    id: "c1".into(),
                    status: Some("completed".into()),
                    title: None,
                    diffs: Vec::new(),
                },
            ),
            entry(
                4,
                ThreadEvent::Card {
                    plan_revision: None,
                    id: "k1".into(),
                    question: "Merge?".into(),
                    options: vec!["Allow".into(), "Refuse".into()],
                    recommended: None,
                    steps: Vec::new(),
                },
            ),
            entry(
                5,
                ThreadEvent::CardAnswer {
                    id: "k1".into(),
                    answer: "Refuse".into(),
                    auto: false,
                },
            ),
            entry(
                6,
                ThreadEvent::Usage {
                    input_tokens: 10,
                    output_tokens: 2,
                },
            ),
            entry(
                7,
                ThreadEvent::Usage {
                    input_tokens: 5,
                    output_tokens: 1,
                },
            ),
        ];
        let view = thread_view(meta, &entries, RunState::default(), false);
        assert_eq!(view.items.len(), 3);
        assert_eq!(
            view.items[1],
            ThreadItem::Activity {
                summary: "read 1 file".into(),
                steps: vec![ThreadItem::Tool {
                    id: "c1".into(),
                    title: "Read file".into(),
                    kind: "read".into(),
                    status: "completed".into(),
                    diffs: Vec::new()
                }],
            }
        );
        assert!(
            matches!(&view.items[2], ThreadItem::Card { answer: Some(answer), .. } if answer == "Refuse")
        );
        assert_eq!((view.input_tokens, view.output_tokens), (15, 3));
    }

    #[test]
    fn gives_each_worker_a_row_and_its_own_transcript() {
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        };
        let tagged = |seq, worker: &str, event| LedgerEntry {
            worker: Some(worker.into()),
            ..entry(seq, event)
        };
        let entries = vec![
            entry(
                1,
                ThreadEvent::UserMessage {
                    text: "build it".into(),
                    attachments: Vec::new(),
                },
            ),
            entry(
                2,
                ThreadEvent::WorkerQueued {
                    routing_reason: Some("Project role".into()),
                    worker: "w1".into(),
                    role: Role::Builder,
                    provider: "codex".into(),
                    title: Some("Fix the form".into()),
                    group: None,
                },
            ),
            tagged(
                3,
                "w1",
                ThreadEvent::WorkerStarted {
                    worker: "w1".into(),
                    role: Role::Builder,
                    provider: "codex".into(),
                    model: Some("strong".into()),
                    model_set: true,
                },
            ),
            tagged(
                4,
                "w1",
                ThreadEvent::AgentMessage {
                    text: "done".into(),
                },
            ),
            tagged(
                5,
                "w1",
                ThreadEvent::Usage {
                    input_tokens: 7,
                    output_tokens: 3,
                },
            ),
            entry(
                6,
                ThreadEvent::WorkerFinished {
                    worker: "w1".into(),
                    state: WorkerState::Done,
                    report: "done".into(),
                    files: vec!["src/a.rs".into()],
                },
            ),
            entry(
                7,
                ThreadEvent::WorkerQueued {
                    routing_reason: None,
                    worker: "w2".into(),
                    role: Role::Reviewer,
                    provider: "claude".into(),
                    title: None,
                    group: None,
                },
            ),
        ];
        let view = thread_view(meta, &entries, RunState::default(), false);
        assert_eq!(
            view.items,
            vec![ThreadItem::User {
                text: "build it".into(),
                attachments: Vec::new(),
                at: "2026-12-08T00:00:00.000Z".into(),
                steered: false,
            }]
        );
        assert_eq!(view.workers.len(), 2);
        let builder = &view.workers[0];
        assert_eq!(builder.state, WorkerState::Done);
        assert_eq!(builder.title.as_deref(), Some("Fix the form"));
        assert_eq!(builder.model.as_deref(), Some("strong"));
        assert_eq!(builder.files, vec!["src/a.rs".to_string()]);
        assert_eq!(
            builder.items,
            vec![ThreadItem::Agent {
                text: "done".into(),
                at: "2026-12-08T00:00:00.000Z".into(),
                media: Vec::new(),
                diffs: Vec::new()
            }]
        );
        assert_eq!((builder.input_tokens, builder.output_tokens), (7, 3));
        assert_eq!((view.input_tokens, view.output_tokens), (0, 0));
        let reviewer = &view.workers[1];
        assert_eq!(
            (reviewer.role, reviewer.state),
            (Role::Reviewer, WorkerState::Queued)
        );
        assert_eq!(
            (reviewer.title.clone(), reviewer.group.clone()),
            (None, None)
        );
    }

    #[test]
    fn folds_steps_between_messages_into_one_activity_line() {
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        };
        let tool = |id: &str, kind: &str| ThreadEvent::ToolCall {
            id: id.into(),
            title: format!("{kind} {id}"),
            kind: kind.into(),
            status: "completed".into(),
            diffs: Vec::new(),
        };
        let gate = |decision| ThreadEvent::Gate {
            rule: "edit".into(),
            subject: "Edit a.rs".into(),
            decision,
            reason: "because".into(),
        };
        let events = vec![
            ThreadEvent::UserMessage {
                text: "go".into(),
                attachments: Vec::new(),
            },
            ThreadEvent::Plan {
                plan_revision: None,
                entries: vec!["one".into()],
                statuses: Vec::new(),
            },
            ThreadEvent::AgentThought { text: "hm".into() },
            tool("r1", "read"),
            tool("r2", "read"),
            ThreadEvent::ToolUse {
                tool: "begin_stage".into(),
                arguments: "{}".into(),
                result: "begun".into(),
            },
            gate(Decision::Allowed),
            tool("e1", "edit"),
            tool("x1", "execute"),
            gate(Decision::Refused),
            tool("x2", "execute"),
            ThreadEvent::Subagent {
                id: "a1".into(),
                title: "Map the layout".into(),
            },
            ThreadEvent::ToolCallUpdate {
                id: "a1".into(),
                status: Some("completed".into()),
                title: None,
                diffs: Vec::new(),
            },
            ThreadEvent::Plan {
                plan_revision: None,
                entries: vec!["one".into(), "two".into()],
                statuses: vec!["completed".into()],
            },
            ThreadEvent::AgentMessage {
                text: "done".into(),
            },
        ];
        let entries: Vec<LedgerEntry> = events
            .into_iter()
            .enumerate()
            .map(|(index, event)| entry(index as u64 + 1, event))
            .collect();
        let view = thread_view(meta, &entries, RunState::default(), false);
        let shape: Vec<String> = view
            .items
            .iter()
            .map(|item| match item {
                ThreadItem::User { .. } => "user".to_owned(),
                ThreadItem::Agent { .. } => "agent".to_owned(),
                ThreadItem::Gate { decision, .. } => format!("gate {decision:?}"),
                ThreadItem::Activity { summary, steps } => {
                    format!("{summary} ({} steps)", steps.len())
                }
                other => format!("{other:?}"),
            })
            .collect();
        assert_eq!(
            shape,
            [
                "user",
                "read 2 files · 1 edit · ran 1 command · begin_stage · thought (7 steps)",
                "gate Refused",
                "ran 1 command · 1 other step (2 steps)",
                "agent",
            ]
        );
        let plan: Vec<(&str, StepStatus)> = view
            .plan
            .iter()
            .map(|step| (step.text.as_str(), step.status))
            .collect();
        assert_eq!(
            plan,
            [("one", StepStatus::Completed), ("two", StepStatus::Pending)]
        );
        assert_eq!(view.subagents.len(), 1);
        assert_eq!(view.subagents[0].status, StepStatus::Completed);
    }

    #[test]
    fn a_finished_task_list_clears_when_lucas_starts_something_new() {
        let meta = meta();
        let plan = |statuses: &[&str]| ThreadEvent::Plan {
            plan_revision: None,
            entries: vec!["one".into(), "two".into()],
            statuses: statuses.iter().map(|s| (*s).to_owned()).collect(),
        };
        let user = || ThreadEvent::UserMessage {
            text: "next".into(),
            attachments: Vec::new(),
        };
        let entries = |events: Vec<ThreadEvent>| -> Vec<LedgerEntry> {
            (1..)
                .zip(events)
                .map(|(seq, event)| entry(seq, event))
                .collect()
        };
        let open = entries(vec![plan(&["completed", "in_progress"]), user()]);
        let view = thread_view(meta.clone(), &open, RunState::default(), false);
        assert_eq!(view.plan.len(), 2, "an unfinished list stays");

        let done = entries(vec![plan(&["completed", "completed"]), user()]);
        let view = thread_view(meta.clone(), &done, RunState::default(), false);
        assert!(view.plan.is_empty(), "a finished list gives way");

        let shown = entries(vec![plan(&["completed", "completed"])]);
        let view = thread_view(meta, &shown, RunState::default(), false);
        assert_eq!(
            view.plan.len(),
            2,
            "a finished list shows until the next message"
        );
    }

    #[test]
    fn folds_a_finished_turn_under_one_line_above_its_last_message() {
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        };
        let tool = |id: &str, kind: &str| ThreadEvent::ToolCall {
            id: id.into(),
            title: format!("{kind} {id}"),
            kind: kind.into(),
            status: "completed".into(),
            diffs: Vec::new(),
        };
        let harness = |name: &str| ThreadEvent::ToolUse {
            tool: name.into(),
            arguments: "{}".into(),
            result: "ok".into(),
        };
        let events = vec![
            ThreadEvent::UserMessage {
                text: "go".into(),
                attachments: Vec::new(),
            },
            ThreadEvent::AgentThought { text: "hm".into() },
            harness("delegate"),
            harness("delegate"),
            harness("wait_workers"),
            ThreadEvent::AgentMessage {
                text: "workers are on it".into(),
            },
            tool("r1", "read"),
            ThreadEvent::Gate {
                rule: "edit".into(),
                subject: "Edit a.rs".into(),
                decision: Decision::Refused,
                reason: "not begun".into(),
            },
            ThreadEvent::Error {
                message: "worker failed".into(),
            },
            ThreadEvent::AgentMessage {
                text: "done".into(),
            },
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
            ThreadEvent::UserMessage {
                text: "more".into(),
                attachments: Vec::new(),
            },
            tool("x1", "execute"),
        ];
        let entries: Vec<LedgerEntry> = events
            .into_iter()
            .enumerate()
            .map(|(index, event)| entry(index as u64 + 1, event))
            .collect();
        let view = thread_view(meta, &entries, RunState::default(), false);
        let shape: Vec<String> = view
            .items
            .iter()
            .map(|item| match item {
                ThreadItem::User { text, .. } => format!("user {text}"),
                ThreadItem::Agent { text, .. } => format!("agent {text}"),
                ThreadItem::Turn { summary, items, .. } => {
                    format!("turn {summary} ({})", items.len())
                }
                ThreadItem::Activity { summary, .. } => format!("activity {summary}"),
                ThreadItem::Error { .. } => "error".to_owned(),
                other => format!("{other:?}"),
            })
            .collect();
        assert_eq!(
            shape,
            [
                "user go",
                "turn read 1 file · delegate ×2 · wait_workers · thought · 1 refused (4)",
                "error",
                "agent done",
                "TurnEnded { stop_reason: \"end_turn\" }",
                "user more",
                "activity ran 1 command",
            ]
        );
    }

    #[test]
    fn spec_68_media_joins_its_message_and_a_turns_diffs_join_its_last_message() {
        use harness_contracts::{MediaFile, MediaGroup, MediaKind};
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        };
        let shot = MediaFile {
            path: "C:/shots/a.png".into(),
            kind: MediaKind::Image,
            bytes: 3,
        };
        let change = |added, patch: &str| FileDiff {
            path: "src/a.ts".into(),
            added,
            removed: 1,
            patch: patch.into(),
        };
        let events = vec![
            ThreadEvent::UserMessage {
                text: "look".into(),
                attachments: vec![shot.clone()],
            },
            ThreadEvent::ToolCall {
                id: "e1".into(),
                title: "Edit src/a.ts".into(),
                kind: "edit".into(),
                status: "pending".into(),
                diffs: Vec::new(),
            },
            ThreadEvent::ToolCallUpdate {
                id: "e1".into(),
                status: Some("completed".into()),
                title: None,
                diffs: vec![change(2, "+one")],
            },
            ThreadEvent::AgentMessage {
                text: "first".into(),
            },
            ThreadEvent::ToolCall {
                id: "e2".into(),
                title: "Edit src/a.ts".into(),
                kind: "edit".into(),
                status: "completed".into(),
                diffs: vec![change(1, "+two")],
            },
            ThreadEvent::AgentMessage {
                text: "see shots".into(),
            },
            ThreadEvent::Media {
                groups: vec![MediaGroup {
                    folder: Some("C:/shots".into()),
                    files: vec![shot.clone()],
                    total: 1,
                }],
            },
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ];
        let entries: Vec<LedgerEntry> = events
            .into_iter()
            .enumerate()
            .map(|(index, event)| entry(index as u64 + 1, event))
            .collect();
        let view = thread_view(meta, &entries, RunState::default(), false);
        let ThreadItem::User { attachments, .. } = &view.items[0] else {
            panic!("a user message first");
        };
        assert_eq!(attachments, &[shot]);
        let reply = view
            .items
            .iter()
            .find_map(|item| match item {
                ThreadItem::Agent {
                    text, media, diffs, ..
                } => Some((text, media, diffs)),
                _ => None,
            })
            .expect("the turn's last message stays in view");
        assert_eq!(reply.0, "see shots");
        assert_eq!(reply.1.len(), 1);
        assert_eq!(
            reply.2,
            &[FileDiff {
                path: "src/a.ts".into(),
                added: 3,
                removed: 2,
                patch: "+one\n+two".into(),
            }]
        );
    }

    #[test]
    fn spec_69_an_unfinished_turn_names_its_step_and_start() {
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        };
        let mut entries = vec![
            entry(
                1,
                ThreadEvent::UserMessage {
                    text: "test it".into(),
                    attachments: Vec::new(),
                },
            ),
            entry(
                2,
                ThreadEvent::ToolCall {
                    id: "c1".into(),
                    title: "cargo test".into(),
                    kind: "execute".into(),
                    status: "in_progress".into(),
                    diffs: Vec::new(),
                },
            ),
        ];
        let view = thread_view(meta.clone(), &entries, RunState::default(), true);
        assert_eq!(view.now.as_deref(), Some("cargo test"));
        assert_eq!(
            view.turn_started_at.as_deref(),
            Some("2026-12-08T00:00:00.000Z")
        );
        entries.push(entry(
            3,
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ));
        entries.push(entry(
            4,
            ThreadEvent::Card {
                plan_revision: None,
                id: "q".into(),
                question: "Which form?".into(),
                options: Vec::new(),
                recommended: None,
                steps: Vec::new(),
            },
        ));
        entries.push(entry(
            5,
            ThreadEvent::CardAnswer {
                id: "q".into(),
                answer: crate::session::DISMISSED.into(),
                auto: false,
            },
        ));
        let view = thread_view(meta, &entries, RunState::default(), false);
        assert_eq!((view.now, view.turn_started_at), (None, None));
        assert!(view.items.iter().any(|item| matches!(
            item,
            ThreadItem::Card {
                dismissed: true,
                ..
            }
        )));
    }

    #[test]
    fn spec_70_a_folded_turn_says_how_long_it_ran_and_what_it_spent() {
        let at = |seq: u64, time: &str, event: ThreadEvent| LedgerEntry {
            at: time.into(),
            ..entry(seq, event)
        };
        let entries = vec![
            at(
                1,
                "2026-12-10T10:00:00.000Z",
                ThreadEvent::UserMessage {
                    text: "go".into(),
                    attachments: Vec::new(),
                },
            ),
            at(
                2,
                "2026-12-10T10:00:30.000Z",
                ThreadEvent::AgentThought { text: "hm".into() },
            ),
            at(
                3,
                "2026-12-10T10:01:00.000Z",
                ThreadEvent::Usage {
                    input_tokens: 100,
                    output_tokens: 20,
                },
            ),
            at(
                4,
                "2026-12-10T10:02:14.000Z",
                ThreadEvent::AgentMessage {
                    text: "done".into(),
                },
            ),
            at(
                5,
                "2026-12-10T10:02:14.500Z",
                ThreadEvent::TurnEnded {
                    stop_reason: "end_turn".into(),
                },
            ),
        ];
        let meta = ThreadMeta {
            id: "t1".into(),
            title: "t".into(),
            provider: "fake".into(),
            project: None,
            created_at: "2026-12-08T00:00:00.000Z".into(),
            session_id: None,
            model: None,
            thought_level: None,
            trust: Default::default(),
            pinned: false,
            archived: false,
        };
        let view = thread_view(meta, &entries, RunState::default(), false);
        let turn = view
            .items
            .iter()
            .find_map(|item| match item {
                ThreadItem::Turn {
                    seconds,
                    input_tokens,
                    output_tokens,
                    ..
                } => Some((*seconds, *input_tokens, *output_tokens)),
                _ => None,
            })
            .unwrap();
        assert_eq!(turn, (Some(134), 100, 20));
    }
}
