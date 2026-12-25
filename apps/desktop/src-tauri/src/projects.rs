//! Projects in the open app: what the window asks for, what a chat's agent asks for, and the
//! news a chat hears from its threads.

pub mod visit;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use harness_contracts::{Project, ProjectDraft, ProjectList, ScheduledThread, ThreadStatus};
use harness_core::projects::{
    self as store, news,
    tools::{self, Answer, Start},
};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::threads::Threads;

/// Tells the page to read the projects again.
pub const CHANGED: &str = "projects-changed";
/// News that arrives this close together becomes one message.
const TOGETHER: Duration = Duration::from_secs(2);

#[derive(Default)]
pub struct Desk {
    /// Threads that changed since their chat last heard of them.
    changed: Mutex<HashSet<String>>,
    look: tokio::sync::Notify,
}

impl Desk {
    fn lock(&self) -> MutexGuard<'_, HashSet<String>> {
        self.changed.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn add(&self, ids: impl IntoIterator<Item = String>) {
        self.lock().extend(ids);
        self.look.notify_one();
    }
}

type Service<'a> = State<'a, Arc<Threads>>;

pub(crate) fn thread_changed(app: &AppHandle, id: &str) {
    if let Some(desk) = app.try_state::<Arc<Desk>>() {
        desk.add([id.to_owned()]);
    }
}

/// The user is back in the chat, so Harness may start turns there again.
pub(crate) fn user_wrote(threads: &Threads, id: &str) {
    let deps = threads.deps();
    let Ok(Some(member)) = deps.store().meta(id).map(|meta| meta.member) else {
        return;
    };
    if member.chat {
        let reset = store::change(&deps.home, &member.project, |project| {
            project.own_turns = 0;
            project.paused = false;
            Ok(())
        });
        if let Err(problem) = reset {
            harness_core::log::note(problem);
        }
    }
}

struct Agents {
    app: AppHandle,
    threads: Arc<Threads>,
}

impl tools::Host for Agents {
    fn start(&self, start: Start) -> Answer<String> {
        let threads = Arc::clone(&self.threads);
        Box::pin(async move { threads.start_for_chat(start).await })
    }

    fn send(&self, thread: String, message: String) -> Answer<()> {
        let threads = Arc::clone(&self.threads);
        Box::pin(async move { threads.send_from_chat(thread, message).await })
    }

    fn status(&self, threads: &[String]) -> Vec<(String, ThreadStatus)> {
        self.threads.status_of(threads)
    }

    fn schedules(&self, project: &str) -> Vec<ScheduledThread> {
        crate::automations::agent::of(&self.app, project)
    }

    fn schedule(
        &self,
        project: &str,
        change: store::schedules::Change,
    ) -> Result<ScheduledThread, String> {
        crate::automations::agent::change(&self.app, project, change)
    }

    fn changed(&self) {
        let _ = self.app.emit(CHANGED, ());
    }
}

pub fn install(app: &tauri::App) {
    let Some(threads) = app.try_state::<Arc<Threads>>() else {
        return;
    };
    let threads = Arc::clone(&threads);
    if let Err(problem) = store::load(&threads.deps().home) {
        app.state::<crate::health::Health>().report(problem);
    }
    tools::install(Agents {
        app: app.handle().clone(),
        threads: Arc::clone(&threads),
    });
    let desk = Arc::new(Desk::default());
    desk.add(threads.in_projects());
    app.manage(Arc::clone(&desk));
    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        loop {
            desk.look.notified().await;
            tokio::time::sleep(TOGETHER).await;
            tell(&handle, &desk, &threads).await;
        }
    });
}

async fn tell(app: &AppHandle, desk: &Desk, threads: &Arc<Threads>) {
    let ids: Vec<_> = std::mem::take(&mut *desk.lock()).into_iter().collect();
    let (service, asked) = (Arc::clone(threads), ids);
    let found = tauri::async_runtime::spawn_blocking(move || service.news(&asked)).await;
    for (project, items) in found.unwrap_or_default() {
        let ids: Vec<_> = items.iter().map(|item| item.thread.clone()).collect();
        match tell_chat(threads, &project, items).await {
            Ok(true) => {
                let _ = app.emit(CHANGED, ());
            }
            // The chat is busy or waits for the user. Its own next change looks again.
            Ok(false) => desk.lock().extend(ids),
            Err(problem) => {
                desk.lock().extend(ids);
                harness_core::log::note(format!("A project's chat could not be told: {problem}"));
            }
        }
    }
}

/// Whether the project's chat hears of a finished thread, so the user hears it from there only.
pub(crate) fn chat_tells(home: &std::path::Path, project: &str) -> bool {
    let limit = harness_core::settings::load_from(&home.join("settings.json"))
        .map_or(0, |settings| settings.threads.project_turns);
    store::get(home, project)
        .is_ok_and(|known| !known.archived && !known.paused && known.own_turns < limit)
}

/// True when the chat has heard everything.
async fn tell_chat(
    threads: &Threads,
    project: &str,
    items: Vec<news::News>,
) -> Result<bool, String> {
    let deps = threads.deps();
    let (home, limit) = (deps.home, deps.settings.threads.project_turns);
    let known = store::get(&home, project)?;
    let items = news::unheard(&known, items);
    if known.archived || items.is_empty() {
        return Ok(true);
    }
    if known.paused || known.own_turns >= limit {
        return Ok(false);
    }
    // Saved before the turn starts, so a crash in between cannot tell it twice.
    let claim = || {
        store::change(&home, project, |project| {
            news::tell(project, &items);
            Ok(true)
        })
    };
    let told = threads
        .wake(&known.chat, news::message(&items), claim)
        .await;
    if told.is_err() {
        store::change(&home, project, |project| {
            project.told.clone_from(&known.told);
            project.own_turns = known.own_turns;
            Ok(())
        })?;
    }
    told
}

/// Runs disk and network work away from the window's own threads.
async fn aside<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command(async)]
pub fn list_projects(threads: Service<'_>) -> Result<ProjectList, String> {
    let deps = threads.deps();
    let mut projects = store::load(&deps.home)?;
    projects.retain(|project| !project.archived);
    Ok(ProjectList {
        projects,
        turn_limit: deps.settings.threads.project_turns,
    })
}

#[tauri::command]
pub async fn create_project(
    app: AppHandle,
    threads: Service<'_>,
    draft: ProjectDraft,
) -> Result<Project, String> {
    let project = threads.create_project(draft).await?;
    let _ = app.emit(CHANGED, ());
    Ok(project)
}

#[tauri::command(async)]
pub fn edit_project(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    name: String,
    about: String,
) -> Result<(), String> {
    let deps = threads.deps();
    let name = store::clean_name(&name)?;
    let chat = store::change(&deps.home, &id, |project| {
        project.name.clone_from(&name);
        about.trim().clone_into(&mut project.about);
        Ok(project.chat.clone())
    })?;
    deps.store()
        .update_meta(&chat, |meta| meta.title = name)
        .map_err(|error| error.to_string())?;
    if let Some(notify) = &deps.notify {
        notify(&chat);
    }
    let _ = app.emit(CHANGED, ());
    Ok(())
}

#[tauri::command]
pub async fn add_project_repository(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    path: Option<String>,
    github: Option<String>,
) -> Result<(), String> {
    let home = threads.deps().home;
    aside(move || {
        let path = path.map(PathBuf::from);
        tools::add_repository(&home, &id, path.as_deref(), github.as_deref(), false)
    })
    .await?;
    let _ = app.emit(CHANGED, ());
    Ok(())
}

/// Takes a repository off the list. Its folder and threads stay.
#[tauri::command(async)]
pub fn remove_project_repository(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    path: String,
) -> Result<(), String> {
    store::change(&threads.deps().home, &id, |project| {
        project.repositories.retain(|known| known.path != path);
        Ok(())
    })?;
    let _ = app.emit(CHANGED, ());
    Ok(())
}

/// Adds a line without `before`. Otherwise replaces that line, or removes it without `text`.
#[tauri::command(async)]
pub fn edit_project_memory(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    before: Option<String>,
    text: Option<String>,
) -> Result<(), String> {
    store::change(&threads.deps().home, &id, |project| {
        // An agent may have moved the lines since the page read them.
        let line = match before {
            Some(before) => Some(
                1 + project
                    .memory
                    .iter()
                    .position(|line| *line == before)
                    .ok_or("The memory changed. Look at it again.")?,
            ),
            None => None,
        };
        store::write_memory(project, line, text.as_deref(), false)
    })?;
    let _ = app.emit(CHANGED, ());
    Ok(())
}
