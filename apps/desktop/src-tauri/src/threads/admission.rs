use super::*;

impl Threads {
    pub(super) fn check_hold(&self, id: &str) -> Result<(), String> {
        let open = self.controls(id).map(|c| c.hub.on_hold());
        let held = match open {
            Some(value) => value,
            None => self
                .deps()
                .store()
                .run_state(id)
                .map_err(|error| error.to_string())?
                .is_some_and(|run| run.user_paused == Some(true)),
        };
        if held {
            return Err("Resume this thread before continuing.".into());
        }
        Ok(())
    }

    pub(super) async fn activate(&self, id: &str) -> Result<Arc<Controls>, String> {
        if let Some(active) = self.controls(id) {
            if !active.busy() {
                let mut guard = active.session.lock().await;
                guard
                    .as_mut()
                    .ok_or("Thread changed.")?
                    .own_thread()
                    .map_err(|error| error.to_string())?;
            }
            return Ok(active);
        }
        let session = ThreadSession::open_owned(self.deps(), id).map_err(|e| e.to_string())?;
        Ok(self.adopt(session).await)
    }

    pub(super) fn admit_existing(&self, id: &str) -> Result<(), String> {
        let project = self
            .deps()
            .store()
            .meta(id)
            .map_err(|e| e.to_string())?
            .project;
        self.admit(Some(id), project.map(PathBuf::from)).map(|_| ())
    }
}
