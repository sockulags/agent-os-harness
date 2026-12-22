use super::*;

async fn execute(session: &mut ThreadSession, controls: &Controls, next: Vec<Queued>) {
    if controls.stopped.load(Ordering::SeqCst) || controls.hub.on_hold() {
        controls.running.store(false, Ordering::SeqCst);
        if let Err(error) = controls.inbox.prepend(&controls.id, next) {
            harness_core::log::note(format!("Waiting messages: {error}"));
        }
        return;
    }
    let inbox = controls.inbox.clone();
    let id = controls.id.clone();
    let batch = next.clone();
    session.on_delivery(move || {
        if let Err(error) = inbox.acknowledge(&id, &batch) {
            harness_core::log::note(format!("Delivery receipt: {error}"));
        }
    });
    let _ = session
        .send_batch(
            &next.iter().map(|m| m.text.clone()).collect::<Vec<_>>(),
            next.into_iter().flat_map(|m| m.attachments).collect(),
        )
        .await;
}

impl Threads {
    pub(super) fn run_turn_with(
        &self,
        controls: Arc<Controls>,
        message: String,
        attachments: Vec<MediaFile>,
    ) -> Result<(), String> {
        let batch = self.queued.start_prompt(
            &controls.id,
            Queued {
                legacy_limits: None,
                text: message,
                attachments,
            },
        )?;
        self.schedule(controls, batch);
        Ok(())
    }

    pub(super) fn schedule(&self, controls: Arc<Controls>, mut input: Vec<Queued>) {
        controls.stopped.store(false, Ordering::SeqCst);
        controls.scheduled.store(true, Ordering::SeqCst);
        controls.running.store(true, Ordering::SeqCst);
        let queued = Arc::clone(&self.queued);
        let notify = self.deps().notify;
        tauri::async_runtime::spawn(async move {
            let mut guard = controls.session.lock().await;
            let Some(session) = guard.as_mut() else {
                return;
            };
            loop {
                let active = Arc::downgrade(&controls);
                session.watch_inbox(controls.inbox.changed.clone(), move || {
                    active.upgrade().is_none_or(|thread| {
                        thread.stopped.load(Ordering::SeqCst)
                            || thread.hub.on_hold()
                            || !thread
                                .inbox
                                .texts(&thread.id)
                                .is_ok_and(|rows| rows.is_empty())
                    })
                });
                execute(session, &controls, input).await;
                session.clear_delivery();
                // Decide whether to release the slot under the same lock as enqueue.
                let waiting = {
                    let waiting = queued.next_batch(&controls).unwrap_or_else(|error| {
                        harness_core::log::note(format!("Waiting messages: {error}"));
                        controls.scheduled.store(false, Ordering::SeqCst);
                        Vec::new()
                    });
                    if waiting.is_empty() {
                        if !controls.stopped.load(Ordering::SeqCst)
                            && queued.check_idle(&controls.id).is_ok()
                            && let Err(error) = session.archive_after_reply()
                        {
                            harness_core::log::note(format!("Could not archive thread: {error}"));
                        }
                        break;
                    }
                    waiting
                };
                input = waiting;
            }
            drop(guard);
            if let Some(notify) = notify {
                notify(&controls.id);
            }
        });
    }
}
