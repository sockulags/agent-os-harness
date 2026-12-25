//! Reads one thread for the window, from its open session or its ledger.
use super::*;

/// A rename from the sidebar, or joining a project, reaches the open session's view without reopening it.
pub(super) fn with_current_title(threads: &Threads, mut view: ThreadView) -> ThreadView {
    let deps = threads.deps();
    let current = deps.store().meta(&view.meta.id).ok();
    if let Some(current) = current {
        view.meta.title = current.title;
        view.meta.pinned = current.pinned;
        view.meta.archived = current.archived;
        view.meta.member = current.member;
    }
    view
}

pub(super) async fn open_view(threads: &Threads, id: String) -> Result<ThreadView, String> {
    read_view(threads, id)
}

pub(super) fn read_view(threads: &Threads, id: String) -> Result<ThreadView, String> {
    let mut view = snapshot_view(threads, id)?;
    harness_core::view::answer_previews(&mut view);
    view.waits_for = threads.deferred.waits_for(&view.meta.id);
    Ok(view)
}

fn snapshot_view(threads: &Threads, id: String) -> Result<ThreadView, String> {
    if let Some(controls) = threads.controls(&id) {
        let running = controls.busy();
        let queued = threads.queued.snapshot(&id)?;
        let uncertain = if running {
            None
        } else {
            threads.queued.uncertain(&id)?
        };
        if let Ok(session) = controls.session.try_lock()
            && let Some(session) = session.as_ref()
        {
            return session
                .view()
                .map(|mut view| {
                    view.uncertain = uncertain;
                    (view.queued, view.queue_revision) = queued;
                    view
                })
                .map_err(|error| error.to_string());
        }
        let deps = threads.deps();
        let mut view = session::ledger_view(&deps, &id, Some((&controls.hub, running)))
            .map_err(|error| error.to_string())?;
        controls.mark_live(&mut view);
        harness_core::view::mark_repeated_failures(
            &mut view,
            deps.settings.threads.failure_warning_count,
        );
        view.live = session::live_words(&controls.words);
        (view.queued, view.queue_revision) = queued;
        let waiting = controls.choice.peek();
        if let Some(choice) = waiting {
            view.meta.choose(choice);
        }
        return Ok(view);
    }
    let mut view = session::stored_view(&threads.deps(), &id).map_err(|error| error.to_string())?;
    if let Some(block) = &mut view.run.blocked
        && block.review_state.is_some_and(|state| !state.finished())
    {
        block.review_state = Some(harness_contracts::WorkerState::Stopped);
        block.reason = session::ORPHAN_REPORT.into();
    }
    view.uncertain = threads.queued.uncertain(&id)?;
    (view.queued, view.queue_revision) = threads.queued.snapshot(&id)?;
    Ok(view)
}
