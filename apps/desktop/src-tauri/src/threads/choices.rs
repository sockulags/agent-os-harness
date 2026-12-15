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

    pub(super) fn active(&self) -> bool {
        self.busy()
            || self
                .workers
                .all()
                .iter()
                .any(|worker| !worker.state.finished())
    }

    pub(super) async fn apply_picker(&self, choice: ThreadChoice) -> Result<(), String> {
        if let Some(mode) = choice.mode {
            let mut slot = self
                .session
                .try_lock()
                .map_err(|_| "Wait for the current turn to finish.")?;
            let session = slot.as_mut().ok_or("Thread is closing.")?;
            return session
                .apply_mode(mode)
                .await
                .map_err(|error| error.to_string());
        }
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
