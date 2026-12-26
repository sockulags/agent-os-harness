//! The two timers. GitHub has its own, so a slow answer never delays a schedule.
use super::*;
use harness_core::automations::Next;
use std::{collections::HashMap, time::Duration};

const SCHEDULES: Duration = Duration::from_secs(20);
const PULLS: Duration = Duration::from_secs(120);

pub(super) fn start(app: &AppHandle, desk: Arc<Desk>, threads: Arc<Threads>) {
    let (first, second) = (
        (app.clone(), Arc::clone(&desk), Arc::clone(&threads)),
        (app.clone(), desk, threads),
    );
    tauri::async_runtime::spawn(async move {
        let (app, desk, threads) = first;
        let mut waits = HashMap::new();
        loop {
            // The adapters and the window come first.
            tokio::time::sleep(SCHEDULES).await;
            run_due(&app, &desk, &threads, &mut waits).await;
        }
    });
    tauri::async_runtime::spawn(async move {
        let (app, desk, threads) = second;
        tokio::time::sleep(SCHEDULES).await;
        loop {
            look(&app, &desk, &threads).await;
            tokio::select! {
                () = tokio::time::sleep(PULLS) => {}
                () = desk.look.notified() => {}
            }
        }
    });
}

/// `waits` keeps why a due run has not started, for the day it is given up.
async fn run_due(
    app: &AppHandle,
    desk: &Desk,
    threads: &Arc<Threads>,
    waits: &mut HashMap<String, String>,
) {
    let now = store::local_now();
    let missed = desk.change(|all| {
        let at = clock::now_utc();
        let gone = |row: &mut ScheduledThread| {
            store::missed(row, now, &at, waits.get(&row.id).map(String::as_str))
        };
        Ok(all
            .schedules
            .iter_mut()
            .map(gone)
            .filter(|gone| *gone)
            .count())
    });
    let Ok(missed) = missed else {
        return;
    };
    if missed > 0 {
        announce(app);
    }
    let due = desk
        .read()
        .map(|all| store::due_now(&all.schedules, now))
        .unwrap_or_default();
    for row in due {
        if let Some(reason) = threads.schedule_waits(&row) {
            waits.insert(row.id, reason);
            continue;
        }
        waits.remove(&row.id);
        let started = desk
            .start(threads, &row.id, |row| {
                // It may have been changed or turned off since the list was read.
                let due = store::due(row, now);
                if due {
                    store::skip_until(row, now.date());
                }
                due
            })
            .await;
        if let Err(problem) = started {
            harness_core::log::note(format!("Scheduled thread: {problem}"));
            crate::threads::notices::automation_notice(
                app,
                "A scheduled thread did not start",
                &problem,
            );
        }
        announce(app);
    }
}

async fn look(app: &AppHandle, desk: &Desk, threads: &Arc<Threads>) {
    let Ok(all) = desk.read() else {
        return;
    };
    for watch in all.watches {
        let before = desk.read();
        if let Err(problem) = look_at(app, desk, threads, &watch).await {
            let _ = desk.change(|all| {
                if let Some(row) = same(all, &watch) {
                    row.problem = Some(problem);
                }
                Ok(())
            });
        }
        if desk.read() != before {
            announce(app);
        }
    }
}

/// A GitHub request can outlive an edit to the task on the same thread.
fn same<'a>(all: &'a mut Automations, watch: &PullWatch) -> Option<&'a mut PullWatch> {
    all.watches.iter_mut().find(|row| **row == *watch)
}

fn remove(desk: &Desk, watch: &PullWatch) -> Result<(), String> {
    desk.change(|all| {
        all.watches.retain(|row| row != watch);
        Ok(())
    })
}

#[test]
fn a_late_poll_cannot_claim_a_replaced_task() {
    let mut all = Automations::default();
    let watch = new_watch("team/project".into(), 7, "Fix".into(), "thread".into());
    all.watches.push(watch.clone());
    same(&mut all, &watch).unwrap().when_checks_pass = Some("Merge".into());
    assert!(same(&mut all, &watch).is_none());
}

async fn look_at(
    app: &AppHandle,
    desk: &Desk,
    threads: &Arc<Threads>,
    watch: &PullWatch,
) -> Result<(), String> {
    if threads.is_gone(&watch.thread) {
        return remove(desk, watch);
    }
    // What happens meanwhile is found once the thread is free.
    if !threads.can_wake(&watch.thread) {
        return Ok(());
    }
    let entries = threads
        .deps()
        .store()
        .entries(&watch.thread)
        .map_err(|error| error.to_string())?;
    let turns = store::turns(&entries);
    let asked = watch.clone();
    let state = tauri::async_runtime::spawn_blocking(move || {
        crate::project_git::watching::read(&asked.repository, asked.number, &asked.since)
    })
    .await
    .map_err(|error| error.to_string())??;
    let put = |expected: &PullWatch, next: PullWatch| {
        desk.change(|all| {
            let found = same(all, expected);
            let there = found.is_some();
            if let Some(row) = found {
                *row = next;
            }
            Ok(there)
        })
    };
    match store::next(watch, &state, &turns) {
        Next::Keep(next) => {
            let stopped = next
                .problem
                .clone()
                .filter(|_| watch.problem != next.problem);
            let saved = put(watch, next)?;
            if let Some(problem) = stopped.filter(|_| saved) {
                let title = format!("Pull request #{} needs you", watch.number);
                crate::threads::notices::automation_notice(app, &title, &problem);
            }
            Ok(())
        }
        Next::End => remove(desk, watch),
        Next::Wake {
            watch: next,
            message,
        } => {
            let woken = threads
                .wake(&watch.thread, message, || put(watch, next.clone()))
                .await;
            if woken.is_err() {
                // Nothing reached the thread, so the same news counts as new next time.
                put(&next, watch.clone())?;
            }
            woken.map(|_| ())
        }
    }
}
