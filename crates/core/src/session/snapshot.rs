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
    let entries = store.entries(id)?;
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
    view.render_max_height = deps.settings.media.render_max_height;
    view.history_page_size = deps.settings.threads.history_page_size;
    view.thumbnails = deps.settings.media.thumbnails;
    view.paste_as_file_lines = deps.settings.media.paste_as_file_lines;
    view.table_rows = deps.settings.media.table_rows;
    crate::view::mark_stalled(
        &mut view,
        crate::clock::now_millis(),
        deps.settings.threads.stall_minutes,
    );
    view.follow_up = deps.settings.threads.follow_up;
    Ok(view)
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
