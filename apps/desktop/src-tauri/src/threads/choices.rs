use super::*;

impl Threads {
    // The admission lock keeps local sends out until the replacement owns the thread.
    pub(super) async fn retire_idle_session(&self, id: &str) -> Result<(), String> {
        self.check_session_change(id)?;
        let Some(old) = self.controls(id) else {
            return Ok(());
        };
        let mut slot = old.session.lock().await;
        if let Some(pending) = old.choice.peek() {
            let session = slot.as_mut().ok_or("Thread is closing.")?;
            if let Err(error) = session.apply_choice().await {
                old.choice.set(pending);
                return Err(error.to_string());
            }
        }
        self.sessions().remove(id);
        if let Some(session) = slot.take() {
            session.close().await;
        }
        Ok(())
    }
}

impl Controls {
    pub(super) fn busy(&self) -> bool {
        self.scheduled.load(Ordering::SeqCst)
    }

    pub(super) fn mark_live(&self, view: &mut ThreadView) {
        self.workers.mark_restarts(view);
        self.canceller.mark_live(view);
    }

    pub(super) fn active(&self) -> bool {
        self.busy()
            || self.canceller.has_helpers()
            || self
                .workers
                .all()
                .iter()
                .any(|worker| !worker.state.finished())
    }

    pub(super) async fn apply_picker(&self, choice: ThreadChoice) -> Result<(), String> {
        self.choice.set(choice);
        // When no turn holds the session, the choice is saved now; otherwise the next turn takes it.
        if let Ok(mut session) = self.session.try_lock()
            && let Some(session) = session.as_mut()
        {
            session
                .apply_choice()
                .await
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

/// Spec 58: a model, thought level or trust level picked in the thread. It holds from the
/// next turn; a turn that is running keeps what it started with.
#[tauri::command]
pub async fn change_choice(
    threads: Shared<'_>,
    id: String,
    choice: ThreadChoice,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.record_trust_choice(&id, choice.trust)?;
    let Some(controls) = threads.controls(&id) else {
        return session::change_stored_choice(&threads.deps(), &id, choice)
            .map_err(|error| error.to_string());
    };
    controls.apply_picker(choice).await?;
    if let Some(notify) = &threads.deps().notify {
        notify(&id);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn main_agents(
    threads: Shared<'_>,
    project: Option<String>,
) -> Result<Vec<MainAgentChoice>, String> {
    let deps = threads.deps();
    let settings = harness_core::settings::load_for_project(
        &deps.home.join("settings.json"),
        project.as_deref().map(std::path::Path::new),
    )?;
    let mut choices = session::with_pickers(
        main_agent_choices(deps.probe.as_ref(), &deps.providers),
        &settings.pickers,
    );
    for choice in &mut choices {
        if let Err(reason) = harness_core::settings::check_provider(&settings, &choice.provider) {
            choice.available = false;
            choice.reason = Some(reason);
        }
    }
    Ok(choices)
}

/// The trust level the new-thread page preselects (setting `threads.defaultTrust`).
#[tauri::command(async)]
pub fn default_trust(threads: Shared<'_>) -> Trust {
    threads.deps().settings.threads.default_trust
}
