//! What a project's agent does with the schedules that write to its chat.

use harness_core::projects::schedules::{self, Change};

use super::*;

fn desk(app: &AppHandle) -> Option<Arc<Desk>> {
    app.try_state::<Arc<Desk>>()
        .map(|desk| Arc::clone(desk.inner()))
}

pub(crate) fn of(app: &AppHandle, project: &str) -> Vec<ScheduledThread> {
    let mut all = desk(app)
        .and_then(|desk| desk.read().ok())
        .unwrap_or_default()
        .schedules;
    all.retain(|row| row.in_project.as_deref() == Some(project));
    all
}

pub(crate) fn change(
    app: &AppHandle,
    project: &str,
    change: Change,
) -> Result<ScheduledThread, String> {
    let desk = desk(app).ok_or("Schedules are not available here.")?;
    let row = desk.change(|all| {
        let id = free_id(all);
        schedules::apply(&mut all.schedules, project, change, id, store::local_now())
    })?;
    announce(app);
    Ok(row)
}
