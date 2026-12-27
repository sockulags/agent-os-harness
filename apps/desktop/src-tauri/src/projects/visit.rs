//! The user's own steps in a project: coming back to its chat, moving a thread and its files.
use super::*;
use harness_contracts::{MediaFile, ProjectAway, ProjectFile};
use harness_core::projects::{away, files};

/// The user is in the chat. Gives what happened when they have been away for long.
#[tauri::command]
pub async fn visit_project(
    threads: Service<'_>,
    id: String,
) -> Result<Option<ProjectAway>, String> {
    let threads = Arc::clone(threads.inner());
    crate::aside(move || {
        let deps = threads.deps();
        let minutes = deps.settings.threads.away_minutes;
        let now = harness_core::clock::now_utc();
        let since = store::change(&deps.home, &id, |project| {
            Ok(away::arrive(project, &now, minutes))
        })?;
        Ok(match since {
            Some(since) => away::summary(since, &threads.project_threads(&id)?),
            None => None,
        })
    })
    .await
}

/// Puts a thread in a project, or takes it out when `project` is none.
#[tauri::command]
pub async fn move_thread(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    project: Option<String>,
) -> Result<(), String> {
    threads.move_thread(&id, project).await?;
    let _ = app.emit(CHANGED, ());
    Ok(())
}

/// Lists the project's files and lets the window show them.
#[tauri::command]
pub async fn project_files(
    threads: Service<'_>,
    allowed: State<'_, crate::media::Allowed>,
    id: String,
) -> Result<Vec<ProjectFile>, String> {
    let threads = Arc::clone(threads.inner());
    let found = crate::aside(move || {
        let deps = threads.deps();
        let hidden = store::get(&deps.home, &id)?.hidden_files;
        let store = deps.store();
        let all: Vec<_> = threads
            .in_project(&id)
            .into_iter()
            .map(|thread| {
                let entries = store.entries(&thread).unwrap_or_default();
                (thread, entries)
            })
            .collect();
        Ok(files::list(&deps.home, &id, &all, &hidden))
    })
    .await?;
    for known in &found {
        allowed.grant(PathBuf::from(&known.file.path));
    }
    Ok(found)
}

/// Copies files the user attached into the project's own folder.
#[tauri::command]
pub async fn add_project_files(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    files: Vec<MediaFile>,
) -> Result<(), String> {
    let home = threads.deps().home;
    crate::aside(move || {
        store::get(&home, &id)?;
        files::add(&home, &id, &files)
    })
    .await?;
    let _ = app.emit(CHANGED, ());
    Ok(())
}

/// Takes a file off the project's list. Only one in the project's own folder is deleted.
#[tauri::command]
pub async fn remove_project_file(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    path: String,
) -> Result<(), String> {
    let home = threads.deps().home;
    crate::aside(move || {
        store::get(&home, &id)?;
        files::delete(&home, &id, std::path::Path::new(&path))?;
        store::change(&home, &id, |project| {
            let now = harness_core::clock::now_utc();
            project.hidden_files.insert(path, now);
            Ok(())
        })
    })
    .await?;
    let _ = app.emit(CHANGED, ());
    Ok(())
}

/// What the agent in the project's chat is told before the user's words.
#[tauri::command(async)]
pub fn project_prompt(threads: Service<'_>, id: String) -> Result<String, String> {
    let member = harness_contracts::ProjectMember {
        project: id,
        chat: true,
    };
    store::for_prompt(&threads.deps().home, &member)
}
