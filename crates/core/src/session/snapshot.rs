use super::*;

pub fn stored_view(deps: &SessionDeps, id: &str) -> Result<ThreadView, SessionError> {
    ledger_view(deps, id, None)
}

pub fn ledger_view(
    deps: &SessionDeps,
    id: &str,
    live: Option<(&RunHub, bool)>,
) -> Result<ThreadView, SessionError> {
    let store = deps.store();
    let meta = store.meta(id)?;
    let mut entries = store.entries(id)?;
    if live.is_none()
        && let Some(event) = unsaved::Unsaved::of(&deps.home, id).lost(&entries)
    {
        entries.push(LedgerEntry {
            seq: entries.last().map_or(1, |entry| entry.seq + 1),
            at: entries
                .last()
                .map_or_else(String::new, |entry| entry.at.clone()),
            worker: None,
            event,
        });
    }
    let (state, running) = match live {
        Some((hub, running)) => (hub.state(), running),
        None => {
            let mut state = deps.for_chat(store.run_state(id)?.unwrap_or_default());
            RunGate::replay_plan(&mut state, &entries);
            (state, false)
        }
    };
    let mut view = crate::view::thread_view(meta, &entries, state, running);
    if live.is_none() {
        for worker in view.workers.iter_mut().filter(|w| !w.state.finished()) {
            worker.state = WorkerState::Stopped;
            worker.report = Some(ORPHAN_REPORT.into());
            for (node, step) in view.graph.iter_mut().flatten().zip(&mut view.plan) {
                if node.owner.as_ref() == Some(&worker.id) && node.waiting.is_empty() {
                    node.status = "stopped".into();
                    step.status = harness_contracts::StepStatus::Stopped;
                }
            }
        }
        for helper in view.subagents.iter_mut().filter(|h| h.status.active()) {
            helper.status = harness_contracts::SubagentStatus::Stopped;
        }
    }
    apply_settings(&mut view, &deps.settings);
    Ok(view)
}

fn apply_settings(view: &mut ThreadView, settings: &Settings) {
    view.render_max_height = settings.media.render_max_height;
    view.history_page_size = settings.threads.history_page_size;
    view.thumbnails = settings.media.thumbnails;
    view.paste_as_file_lines = settings.media.paste_as_file_lines;
    view.table_rows = settings.media.table_rows;
    view.follow_up = settings.threads.follow_up;
    crate::view::mark_stalled(
        view,
        crate::clock::now_millis(),
        settings.threads.stall_minutes,
    );
}

impl SessionDeps {
    // Preserve historical records and pause requests. Old workflow blockers must not
    // restart review or stop a new conversation, even before its first new message.
    pub(super) fn for_chat(&self, state: RunState) -> RunState {
        if self.legacy_workflow
            || state.phase == RunPhase::Ended
            || (state.run.is_none()
                && state.quality_issue.is_none()
                && state.blocked.is_none()
                && !crate::run_gate::closing(&state))
        {
            return state;
        }
        RunState {
            plan_revision: state.plan_revision,
            user_paused: state.user_paused,
            ..Default::default()
        }
    }
}

impl ThreadSession {
    /// What the thread view shows now.
    pub fn view(&self) -> Result<ThreadView, SessionError> {
        let thread = lock(&self.thread);
        let mut meta = thread.meta().clone();
        if let Some(choice) = self.choice.peek() {
            meta.choose(choice);
        }
        let mut view = crate::view::thread_view(
            meta,
            &thread.replay()?,
            self.hub.state(),
            self.running.load(Ordering::SeqCst),
        );
        self.mark_live(&mut view);
        view.undo_builder = self.workers.undoable_builder();
        view.live = live_words(&self.stream.words);
        apply_settings(&mut view, &self.deps.settings);
        crate::view::mark_repeated_failures(
            &mut view,
            self.deps.settings.threads.failure_warning_count,
        );
        Ok(view)
    }
}
