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

    /// Brings in schedules from a backup.
    pub(crate) fn import(&self, edit: &mut dyn FnMut(&mut Automations)) -> Result<(), String> {
        self.change(|all| {
            edit(all);
            Ok(())
        })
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
    let (handle, own, service) = (app.handle().clone(), desk.clone(), Arc::clone(&threads));
    store::request::install(move |asked| {
        let (app, desk, threads) = (handle.clone(), own.clone(), Arc::clone(&service));
        Box::pin(async move { watch_for_agent(&app, &desk, &threads, asked).await })
    });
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

/// The pull request in the thread's project: its repository and title.
async fn find_pull(threads: &Threads, id: &str, number: u32) -> Result<(String, String), String> {
    let meta = threads
        .deps()
        .store()
        .meta(id)
        .map_err(|error| error.to_string())?;
    let project = PathBuf::from(meta.project.ok_or("This thread has no project.")?);
    tauri::async_runtime::spawn_blocking(move || {
        crate::project_git::watching::find(&project, number)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn new_watch(repository: String, number: u32, title: String, thread: String) -> PullWatch {
    PullWatch {
        repository,
        number,
        title,
        thread,
        since: clock::now_utc(),
        failed_head: None,
        attempts: 0,
        when_checks_pass: None,
        green_head: None,
        seen: Vec::new(),
        last_wake: None,
        problem: None,
    }
}

/// The thread is woken for this pull request from now on, instead of any other thread.
#[tauri::command]
pub async fn watch_pull(
    desk: Shared<'_>,
    threads: State<'_, Arc<Threads>>,
    id: String,
    number: u32,
) -> Result<(), String> {
    let (repository, title) = find_pull(&threads, &id, number).await?;
    desk.change(|all| {
        all.watches
            .retain(|row| row.repository != repository || row.number != number);
        all.watches.push(new_watch(repository, number, title, id));
        Ok(())
    })?;
    desk.look.notify_one();
    Ok(())
}

/// An agent asked for its own thread. It never takes a watch from another thread, and what the
/// watch already knows stays.
fn ask(all: &mut Automations, fresh: PullWatch, task: Option<String>) -> Result<(), String> {
    let known = all
        .watches
        .iter()
        .position(|row| row.repository == fresh.repository && row.number == fresh.number);
    let row = match known {
        Some(index) if all.watches[index].thread != fresh.thread => {
            return Err("Another thread watches this pull request. The user can move the watch under Git in this thread.".into());
        }
        Some(index) => &mut all.watches[index],
        None => {
            all.watches.push(fresh);
            all.watches.last_mut().expect("just added")
        }
    };
    row.when_checks_pass = task;
    row.green_head = None;
    row.attempts = 0;
    row.problem = None;
    Ok(())
}

async fn watch_for_agent(
    app: &AppHandle,
    desk: &Desk,
    threads: &Threads,
    asked: store::request::Request,
) -> Result<String, String> {
    let (repository, title) = find_pull(threads, &asked.thread, asked.number).await?;
    let told = if asked.when_checks_pass.is_some() {
        "checks fail, someone comments or all checks have passed"
    } else {
        "checks fail or someone comments"
    };
    let answer = format!(
        "Harness watches {repository}#{} and wakes this thread when {told}. End your turn when nothing else is left to do. Do not wait for the checks yourself.",
        asked.number
    );
    let fresh = new_watch(repository, asked.number, title, asked.thread);
    desk.change(|all| ask(all, fresh, asked.when_checks_pass))?;
    announce(app);
    desk.look.notify_one();
    Ok(answer)
}
#[tauri::command(async)]
pub fn unwatch_pull(desk: Shared<'_>, repository: String, number: u32) -> Result<(), String> {
    desk.change(|all| {
        all.watches
            .retain(|row| row.repository != repository || row.number != number);
        Ok(())
    })
}

pub(crate) fn announce(app: &AppHandle) {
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
    fn an_agent_keeps_its_watch_and_cannot_take_one_from_another_thread() {
        let fresh = |thread: &str| new_watch("team/project".into(), 7, "Fix".into(), thread.into());
        let mut all = Automations::default();
        ask(&mut all, fresh("a"), None).unwrap();
        all.watches[0].seen.push("comment-1".into());
        all.watches[0].attempts = 3;
        ask(&mut all, fresh("a"), Some("Merge it".into())).unwrap();
        assert_eq!(all.watches.len(), 1);
        assert_eq!(all.watches[0].seen, ["comment-1"]);
        assert_eq!(all.watches[0].attempts, 0);
        let before = all.clone();
        assert!(ask(&mut all, fresh("b"), None).is_err());
        assert_eq!(all, before);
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
