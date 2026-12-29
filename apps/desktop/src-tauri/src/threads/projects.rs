//! Threads that belong to a project, and the project's chat.
use super::*;
use harness_contracts::{LedgerEntry, Project, ProjectDraft, ProjectMember, ThreadEvent};
use harness_core::projects::{self as store, news, tools::Start};

mod trust;

impl Threads {
    pub(super) fn is_chat(&self, id: &str) -> bool {
        self.deps
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .store()
            .meta(id)
            .is_ok_and(|meta| meta.member.is_some_and(|member| member.chat))
    }

    /// Makes a project and its chat. No turn runs until the user writes.
    pub(crate) async fn create_project(&self, draft: ProjectDraft) -> Result<Project, String> {
        let name = store::clean_name(&draft.name)?;
        // A broken file is found before a thread is made.
        let home = self.deps().home;
        store::load(&home)?;
        let deps = self.deps();
        let title = name.clone();
        let mut session = tokio::task::spawn_blocking(move || {
            ThreadSession::create(deps, &draft.provider, None, &title, draft.choice)
        })
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
        session.own_thread().map_err(|error| error.to_string())?;
        let chat = session.id();
        let project = store::create(&home, &name, &draft.about, &chat)?;
        self.join(&chat, &project.id, true)?;
        self.adopt(session).await;
        if let Some(notify) = self.deps().notify {
            notify(&chat);
        }
        Ok(project)
    }

    fn join(&self, thread: &str, project: &str, chat: bool) -> Result<(), String> {
        self.deps()
            .store()
            .update_meta(thread, |meta| {
                meta.member = Some(ProjectMember {
                    project: project.to_owned(),
                    chat,
                });
            })
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    /// Starts a thread for the project's chat, with the chat's trust level.
    pub(crate) async fn start_for_chat(self: &Arc<Self>, asked: Start) -> Result<String, String> {
        if !asked.folder.is_dir() {
            return Err(format!("{} is not a folder", asked.folder.display()));
        }
        let chat = self
            .deps()
            .store()
            .meta(&asked.chat)
            .map_err(|error| error.to_string())?;
        let provider = asked
            .provider
            .filter(|provider| !provider.trim().is_empty())
            .unwrap_or_else(|| chat.provider.clone());
        let same = provider == chat.provider;
        let choice = ThreadChoice {
            model: chat.model.filter(|_| same),
            thought_level: chat.thought_level.filter(|_| same),
            trust: self.chat_limit(&asked.project, &asked.chat)?,
        };
        let (session, brief, slot) = self
            .prepare_start(provider, Some(asked.folder), asked.brief, choice)
            .await?;
        let _admission = self.admission.lock().await;
        let id = session.id();
        self.join(&id, &asked.project, false)?;
        let trust = self.chat_limit(&asked.project, &asked.chat)?;
        store::change(&self.deps().home, &asked.project, |project| {
            project.inherited_trust.insert(id.clone(), trust);
            Ok(())
        })?;
        self.deps()
            .store()
            .update_meta(&id, |meta| meta.title = asked.title)
            .map_err(|error| error.to_string())?;
        let controls = self.adopt(session).await;
        self.align_trust(&id, trust).await?;
        let home = &self.deps().home;
        if let Some((assignment, role)) = &asked.squad {
            store::squad::bind(home, &asked.project, assignment, role, &id)?;
        }
        if let Err(error) = self.run_turn_with(controls, brief, Vec::new()) {
            if let Some((assignment, role)) = &asked.squad {
                store::squad::enqueue_failed(home, &asked.project, assignment, role, &id)?;
            }
            return Err(error);
        }
        drop(slot);
        Ok(id)
    }

    pub(crate) async fn send_from_chat(
        &self,
        chat: String,
        id: String,
        message: String,
    ) -> Result<(), String> {
        self.send_now(id, message, Vec::new(), None, Some(chat))
            .await
    }

    pub(crate) fn status_of(&self, ids: &[String]) -> Vec<(String, ThreadStatus)> {
        rows::changed_rows(self, ids)
            .unwrap_or_default()
            .into_iter()
            .filter(|row| ids.contains(&row.meta.id))
            .map(|row| (row.meta.id, row.status))
            .collect()
    }

    /// What is new in these threads, by project. Threads that still work have nothing new.
    pub(crate) fn news(&self, ids: &[String]) -> HashMap<String, Vec<news::News>> {
        let store = self.deps().store();
        let mut found: HashMap<String, Vec<_>> = HashMap::new();
        for row in rows::changed_rows(self, ids).unwrap_or_default() {
            let Some(member) = row.meta.member.as_ref().filter(|member| !member.chat) else {
                continue;
            };
            if !ids.contains(&row.meta.id) {
                continue;
            }
            let entries = store.entries(&row.meta.id).unwrap_or_default();
            if let Some(item) = news::of(&row, &entries) {
                found.entry(member.project.clone()).or_default().push(item);
            }
        }
        let home = self.deps().home;
        for project in store::load(&home).unwrap_or_default() {
            let handed = store::tools::handed(&home, &project);
            if !project.archived && !handed.is_empty() {
                found.entry(project.id).or_default().extend(handed);
            }
        }
        found
    }

    /// The threads of one project with their history, without its chat.
    pub(crate) fn project_threads(
        &self,
        project: &str,
    ) -> Result<Vec<(ThreadRow, Vec<LedgerEntry>)>, String> {
        let store = self.deps().store();
        let ids: Vec<_> = store::tools::threads(&store, project)?
            .into_iter()
            .map(|meta| meta.id)
            .collect();
        let rows = rows::changed_rows(self, &ids)?;
        Ok(rows
            .into_iter()
            .filter(|row| ids.contains(&row.meta.id))
            .map(|row| {
                let entries = store.entries(&row.meta.id).unwrap_or_default();
                (row, entries)
            })
            .collect())
    }

    /// The open threads of one project, with its chat.
    pub(crate) fn in_project(&self, project: &str) -> Vec<String> {
        let all = self.deps().store().list().unwrap_or_default();
        all.into_iter()
            .filter(|meta| {
                !meta.archived
                    && meta
                        .member
                        .as_ref()
                        .is_some_and(|member| member.project == project)
            })
            .map(|meta| meta.id)
            .collect()
    }

    /// Whether the end of this turn is no news to the user by itself. The chat tells about its
    /// threads, and it speaks once for all of them: news it passes on while others still work
    /// waits for the last one. An answer to the user's own words is always told.
    pub(super) fn finishes_quietly(
        &self,
        id: &str,
        member: &ProjectMember,
        entries: &[LedgerEntry],
    ) -> bool {
        if !member.chat {
            // A chat that waits for the user to sort out a failed message hears nothing.
            let home = self.deps().home;
            return store::get(&home, &member.project).is_ok_and(|project| {
                crate::projects::chat_tells(&home, &project)
                    && (self.running(&project.chat) || self.can_wake(&project.chat))
            });
        }
        let asked = entries.iter().rev().find_map(|entry| match &entry.event {
            ThreadEvent::UserMessage { text, .. } if entry.worker.is_none() => Some(text),
            _ => None,
        });
        asked.is_some_and(|text| text.starts_with(news::OPENING))
            && self
                .in_project(&member.project)
                .iter()
                .any(|other| other != id && self.running(other))
    }

    /// Puts an idle thread in `to`, or lets it stand alone. Its history and folder stay, and its
    /// repository joins the project. The chat hears of it only when something new happens there.
    pub(crate) async fn move_thread(&self, id: &str, to: Option<String>) -> Result<(), String> {
        let _admission = self.admission.lock().await;
        let deps = self.deps();
        let meta = deps.store().meta(id).map_err(|error| error.to_string())?;
        let from = meta.member.as_ref();
        if from.is_some_and(|member| member.chat) {
            return Err("A project's chat stays in its project.".into());
        }
        if from.map(|member| &member.project) == to.as_ref() {
            return Ok(());
        }
        if self.running(id) {
            return Err("Wait until the thread is done, or stop it, before you move it.".into());
        }
        if let Some(project) = &to
            && store::get(&deps.home, project)?.archived
        {
            return Err("This project is archived.".into());
        }
        // The next message opens the session again, with the tools of where the thread is then.
        self.retire_idle_session(id).await?;
        if let Some(previous) = from {
            store::tools::Submission::detach(&deps.home, &previous.project, id)?;
        }
        if let Some(project) = &to {
            let repository = meta
                .project
                .as_deref()
                .and_then(|folder| store::repository::at(std::path::Path::new(folder), false).ok());
            let heard = rows::changed_rows(self, &[id.to_owned()])?
                .iter()
                .find(|row| row.meta.id == id)
                .and_then(|row| {
                    let entries = deps.store().entries(id).unwrap_or_default();
                    news::of(row, &entries)
                });
            store::change(&deps.home, project, |project| {
                if let Some(repository) = repository {
                    store::add_repository(project, repository);
                }
                if let Some(heard) = heard {
                    project.told.insert(heard.thread, heard.mark);
                }
                Ok(())
            })?;
        }
        let gone = meta.member.map(|member| member.project);
        lifecycle::change_meta(self, id, |meta| {
            meta.member = to.map(|project| ProjectMember {
                project,
                chat: false,
            });
        })?;
        if let Some(project) = gone {
            store::change(&deps.home, &project, |project| {
                project.told.remove(id);
                project.inherited_trust.remove(id);
                Ok(())
            })?;
        }
        Ok(())
    }

    /// Why a schedule its agent made waits for the user. Such a run is a turn nobody asked for.
    fn agent_waits(&self, project: &harness_contracts::Project) -> Option<String> {
        let limit = self.deps().settings.threads.project_turns;
        (project.paused || project.own_turns >= limit)
            .then(|| "The project waits until you write in its chat.".into())
    }

    /// Why a scheduled message cannot go to the project's chat now.
    pub(crate) fn chat_waits(&self, project: &str, by_agent: bool) -> Option<String> {
        let known = store::get(&self.deps().home, project).ok()?;
        if by_agent && let Some(reason) = self.agent_waits(&known) {
            return Some(reason);
        }
        (!self.can_wake(&known.chat)).then(|| "The project's chat is busy.".into())
    }

    /// Sends a schedule's words to the project's chat and gives the chat's id. The user's own
    /// words let the chat take turns by itself again. The agent's do not.
    pub(super) async fn send_scheduled(
        &self,
        project: &str,
        schedule: &harness_contracts::ScheduledThread,
    ) -> Result<String, String> {
        let known = store::get(&self.deps().home, project)?;
        if known.archived {
            return Err("The project is archived.".into());
        }
        if schedule.by_agent
            && let Some(problem) = self.agent_waits(&known)
        {
            return Err(problem);
        }
        let text = store::schedules::words(schedule);
        let count = || {
            store::change(&self.deps().home, project, |project| {
                if schedule.by_agent {
                    project.own_turns = project.own_turns.saturating_add(1);
                }
                Ok(true)
            })
        };
        if !self.wake(&known.chat, text, count).await? {
            return Err("The project's chat was busy.".into());
        }
        if !schedule.by_agent {
            crate::projects::user_wrote(self, &known.chat);
        }
        Ok(known.chat)
    }

    /// Every thread that is in a project, for the first look after a start.
    pub(crate) fn in_projects(&self) -> Vec<String> {
        self.deps()
            .store()
            .list()
            .unwrap_or_default()
            .into_iter()
            .filter(|meta| !meta.archived && meta.member.is_some())
            .map(|meta| meta.id)
            .collect()
    }

    /// Archives the chat with the project's threads. Nothing changes while one of them works.
    pub(super) fn archive_project(&self, chat: &str) -> Result<(), String> {
        let (home, project) = self.project_of(chat)?;
        let mut all: Vec<_> = store::tools::threads(&self.deps().store(), &project)?
            .into_iter()
            .map(|meta| meta.id)
            .collect();
        all.push(chat.to_owned());
        for id in &all {
            if self.running(id) {
                return Err("Stop the project's threads before you archive it.".into());
            }
            self.queued.check_idle(id)?;
        }
        store::change(&home, &project, |project| {
            project.archived = true;
            project.archived_with = all.clone();
            Ok(())
        })?;
        for id in &all {
            lifecycle::change_meta(self, id, |meta| meta.archived = true)?;
        }
        Ok(())
    }

    pub(super) fn restore_project(&self, chat: &str) -> Result<(), String> {
        let (home, project) = self.project_of(chat)?;
        let all = store::change(&home, &project, |project| {
            project.archived = false;
            Ok(std::mem::take(&mut project.archived_with))
        })?;
        lifecycle::change_meta(self, chat, |meta| meta.archived = false)?;
        for id in all.iter().filter(|id| *id != chat && !self.is_gone(id)) {
            lifecycle::change_meta(self, id, |meta| meta.archived = false)?;
        }
        Ok(())
    }

    fn project_of(&self, chat: &str) -> Result<(PathBuf, String), String> {
        let deps = self.deps();
        let member = deps.store().meta(chat).map_err(|error| error.to_string())?;
        let member = member.member.ok_or("This thread is not in a project.")?;
        Ok((deps.home, member.project))
    }
}
