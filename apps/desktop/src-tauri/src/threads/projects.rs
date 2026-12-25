//! Threads that belong to a project, and the project's chat.
use super::*;
use harness_contracts::{Project, ProjectDraft, ProjectMember};
use harness_core::projects::{self as store, news, tools::Start};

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
            trust: chat.trust,
        };
        let (session, brief, slot) = self
            .prepare_start(provider, Some(asked.folder), asked.brief, choice)
            .await?;
        let _admission = self.admission.lock().await;
        let id = session.id();
        self.join(&id, &asked.project, false)?;
        self.deps()
            .store()
            .update_meta(&id, |meta| meta.title = asked.title)
            .map_err(|error| error.to_string())?;
        let controls = self.adopt(session).await;
        self.run_turn_with(controls, brief, Vec::new())?;
        drop(slot);
        Ok(id)
    }

    pub(crate) async fn send_from_chat(&self, id: String, message: String) -> Result<(), String> {
        self.send_now(id, message, Vec::new(), None).await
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
        found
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
