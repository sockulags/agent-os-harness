//! Starts threads on their schedules and wakes threads when their pull requests need them.
//! Everything runs in the open app, so nothing happens while Harness is closed.

mod timers;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use harness_contracts::{Automations, PullWatch, ScheduleDraft, ScheduleRun, ScheduledThread};
use harness_core::{automations as store, clock};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::threads::Threads;

/// Tells the page to read the automations again.
const CHANGED: &str = "automations-changed";

pub struct Desk {
    home: PathBuf,
    /// An unreadable file stays untouched, and says so on the page.
    saved: Mutex<Result<Automations, String>>,
    /// Lets a new watch look at GitHub at once.
    look: tokio::sync::Notify,
}

type Shared<'a> = State<'a, Arc<Desk>>;

impl Desk {
    fn new(home: PathBuf) -> Self {
        Self {
            saved: Mutex::new(store::load(&home)),
            home,
            look: tokio::sync::Notify::new(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Result<Automations, String>> {
        self.saved.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn read(&self) -> Result<Automations, String> {
        self.lock().clone()
    }

    /// Saves before anyone can see the change. A failed save changes nothing.
    fn change<T>(
        &self,
        edit: impl FnOnce(&mut Automations) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut saved = self.lock();
        let mut next = saved.clone()?;
        let result = edit(&mut next)?;
        if saved.as_ref() != Ok(&next) {
            store::save(&self.home, &next)?;
            *saved = Ok(next);
        }
        Ok(result)
    }

    fn schedule<T>(
        &self,
        id: &str,
        edit: impl FnOnce(&mut ScheduledThread) -> Result<T, String>,
    ) -> Result<T, String> {
        self.change(|all| {
            let row = all.schedules.iter_mut().find(|row| row.id == id);
            edit(row.ok_or("This schedule was removed.")?)
        })
    }

    /// Starts one run and keeps how it went. `claim` marks a due run as taken before the
    /// thread starts, so a crash in between cannot start it twice.
    async fn start(
        &self,
        threads: &Arc<Threads>,
        id: &str,
        claim: impl FnOnce(&mut ScheduledThread) -> bool,
    ) -> Result<(), String> {
        let at = clock::now_utc();
        let run = |thread, problem| {
            Some(ScheduleRun {
                at: at.clone(),
                thread,
                problem,
            })
        };
        let row = self.schedule(id, |row| {
            if !claim(row) {
                return Ok(None);
            }
            row.last_run = run(None, Some("Harness closed before this run started.".into()));
            Ok(Some(row.clone()))
        })?;
        let Some(row) = row else {
            return Ok(());
        };
        let started = threads.start_scheduled(&row).await;
        let problem = started.as_ref().err().cloned();
        // The schedule may have been removed meanwhile. The thread is there all the same.
        let _ = self.schedule(id, |row| {
            row.last_run = run(started.ok(), problem.clone());
            Ok(())
        });
        problem.map_or(Ok(()), Err)
    }
}

/// Whether closing the window should leave Harness running in the tray.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn keeps_open(app: &AppHandle) -> bool {
    app.try_state::<Arc<Desk>>()
        .and_then(|desk| desk.read().ok())
        .is_some_and(|all| !all.watches.is_empty() || all.schedules.iter().any(|row| row.enabled))
}

pub fn install(app: &tauri::App) {
    let (Some(home), Some(threads)) = (
        harness_core::paths::harness_home(),
        app.try_state::<Arc<Threads>>(),
    ) else {
        return;
    };
    let desk = Arc::new(Desk::new(home));
    if let Err(problem) = desk.read() {
        app.state::<crate::health::Health>().report(problem);
    }
    app.manage(Arc::clone(&desk));
    timers::start(app.handle(), desk, Arc::clone(&threads));
}

fn shown(desk: &Desk, threads: &Threads) -> Result<Automations, String> {
    let mut all = desk.read()?;
    let now = store::local_now();
    for row in &mut all.schedules {
        row.next_at = store::next_at(row, now);
        if store::due(row, now) {
            let previous = row.last_run.as_ref().and_then(|run| run.thread.as_deref());
            row.waiting = threads.schedule_waits(previous);
        }
    }
    Ok(all)
}

#[tauri::command(async)]
pub fn automations(
    desk: Shared<'_>,
    threads: State<'_, Arc<Threads>>,
) -> Result<Automations, String> {
    shown(&desk, &threads)
}

#[tauri::command(async)]
pub fn save_schedule(desk: Shared<'_>, draft: ScheduleDraft) -> Result<(), String> {
    if let Some(project) = draft
        .project
        .as_deref()
        .filter(|path| !path.trim().is_empty())
        && !std::path::Path::new(project).is_dir()
    {
        return Err(format!("{project} is not a folder"));
    }
    let now = store::local_now();
    match draft.id.clone() {
        Some(id) => desk.schedule(&id, |row| store::update(row, draft, now)),
        None => desk.change(|all| {
            let mut id = clock::now_millis();
            while all.schedules.iter().any(|row| row.id == id.to_string()) {
                id += 1;
            }
            all.schedules
                .push(store::new_schedule(id.to_string(), draft, now)?);
            Ok(())
        }),
    }
}

#[tauri::command(async)]
pub fn enable_schedule(desk: Shared<'_>, id: String, enabled: bool) -> Result<(), String> {
    desk.schedule(&id, |row| {
        store::enable(row, enabled, store::local_now());
        Ok(())
    })
}

#[tauri::command(async)]
pub fn delete_schedule(desk: Shared<'_>, id: String) -> Result<(), String> {
    desk.change(|all| {
        all.schedules.retain(|row| row.id != id);
        Ok(())
    })
}

/// Runs a schedule now. Its next planned run stays as it is.
#[tauri::command]
pub async fn run_schedule(
    desk: Shared<'_>,
    threads: State<'_, Arc<Threads>>,
    id: String,
) -> Result<(), String> {
    desk.start(threads.inner(), &id, |_| true).await
}

/// The thread is woken for this pull request from now on, instead of any other thread.
#[tauri::command]
pub async fn watch_pull(
    desk: Shared<'_>,
    threads: State<'_, Arc<Threads>>,
    id: String,
    number: u32,
) -> Result<(), String> {
    let meta = threads
        .deps()
        .store()
        .meta(&id)
        .map_err(|error| error.to_string())?;
    let project = PathBuf::from(meta.project.ok_or("This thread has no project.")?);
    let since = clock::now_utc();
    let (repository, title) = tauri::async_runtime::spawn_blocking(move || {
        crate::project_git::watching::find(&project, number)
    })
    .await
    .map_err(|error| error.to_string())??;
    desk.change(|all| {
        all.watches
            .retain(|row| row.repository != repository || row.number != number);
        all.watches.push(PullWatch {
            repository,
            number,
            title,
            thread: id,
            since,
            failed_head: None,
            attempts: 0,
            seen: Vec::new(),
            last_wake: None,
            problem: None,
        });
        Ok(())
    })?;
    desk.look.notify_one();
    Ok(())
}

#[tauri::command(async)]
pub fn unwatch_pull(desk: Shared<'_>, repository: String, number: u32) -> Result<(), String> {
    desk.change(|all| {
        all.watches
            .retain(|row| row.repository != repository || row.number != number);
        Ok(())
    })
}

fn announce(app: &AppHandle) {
    let _ = app.emit(CHANGED, ());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft() -> ScheduleDraft {
        ScheduleDraft {
            id: None,
            provider: "claude".into(),
            project: None,
            message: "Check the build".into(),
            choice: Default::default(),
            time: "08:00".into(),
            days: vec![1],
        }
    }

    #[test]
    fn changes_are_saved_and_a_refused_one_leaves_no_trace() {
        let home = tempfile::tempdir().unwrap();
        let desk = Desk::new(home.path().to_owned());
        let row = store::new_schedule("a".into(), draft(), store::local_now()).unwrap();
        desk.change(|all| {
            all.schedules.push(row);
            Ok(())
        })
        .unwrap();
        let refused = desk.schedule("a", |row| {
            row.enabled = false;
            Err::<(), _>("no".to_owned())
        });
        assert!(refused.is_err());
        assert!(desk.schedule("b", |_| Ok(())).is_err());
        for saved in [desk.read().unwrap(), store::load(home.path()).unwrap()] {
            assert!(saved.schedules[0].enabled);
        }
    }

    #[test]
    fn a_broken_file_refuses_changes_and_keeps_its_content() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(store::path(home.path()), "{ my notes").unwrap();
        let desk = Desk::new(home.path().to_owned());
        assert!(desk.change(|_| Ok(())).is_err());
        assert_eq!(
            std::fs::read_to_string(store::path(home.path())).unwrap(),
            "{ my notes"
        );
    }
}
