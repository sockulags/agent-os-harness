use super::*;
use harness_contracts::WaitingInbox;
use std::fs;

pub(super) struct Queues {
    root: PathBuf,
    access: Mutex<()>,
    pub(super) changed: Arc<tokio::sync::Notify>,
}

impl Queues {
    pub(super) fn new(home: &std::path::Path) -> Self {
        Self {
            root: home.join("threads"),
            access: Mutex::new(()),
            changed: Arc::default(),
        }
    }

    fn folder(&self, id: &str) -> Result<PathBuf, String> {
        if id.is_empty()
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        {
            return Err("Invalid thread id".into());
        }
        Ok(self.root.join(id))
    }

    fn load(&self, id: &str) -> Result<WaitingInbox, String> {
        match fs::read(self.folder(id)?.join("waiting.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| format!("Cannot read waiting messages: {e}")),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                Ok(WaitingInbox::default())
            }
            Err(error) => Err(error.to_string()),
        }
    }

    // One writer across windows. Publish a complete replacement before returning a batch.
    pub(super) fn change<T>(
        &self,
        id: &str,
        edit: impl FnOnce(&mut WaitingInbox) -> T,
    ) -> Result<T, String> {
        let _access = self
            .access
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let folder = self.folder(id)?;
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(folder.join("waiting.lock"))
            .map_err(|e| e.to_string())?;
        lock.lock().map_err(|e| e.to_string())?;
        let mut queue = self.load(id)?;
        let original = queue.clone();
        let result = edit(&mut queue);
        if original != queue {
            queue.revision = original
                .revision
                .checked_add(1)
                .ok_or("Queue revision exhausted")?;
            let tmp = folder.join("waiting.tmp");
            let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
            serde_json::to_writer(&mut file, &queue).map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
            drop(file);
            fs::rename(tmp, folder.join("waiting.json")).map_err(|e| e.to_string())?;
        }
        Ok(result)
    }

    pub(super) fn summary(&self, id: &str) -> (Option<String>, bool) {
        let Ok(q) = self.load(id) else {
            return (None, true);
        };
        let pending = !q.claimed.is_empty() || !q.pending.is_empty() || !q.steering.is_empty();
        (q.last_submitted_at, pending)
    }

    pub(super) fn start_prompt(&self, id: &str, message: Queued) -> Result<Vec<Queued>, String> {
        self.change(id, |q| {
            if !q.claimed.is_empty() || !q.steering.is_empty() || !q.pending.is_empty() {
                return Err("Review the waiting messages first.".into());
            }
            q.last_submitted_at = Some(harness_core::clock::now_utc());
            q.claimed.push(message);
            Ok(q.claimed.clone())
        })?
    }

    /// None means Send now on the waiting batch. A new message may not jump that batch.
    pub(super) fn start_steering(
        &self,
        id: &str,
        new: Option<Queued>,
    ) -> Result<Vec<Queued>, String> {
        self.change(id, |q| {
            Self::check_limits(q)?;
            if !q.steering.is_empty() || (new.is_some() && !q.pending.is_empty()) {
                return Ok(Vec::new());
            }
            q.steering = match new {
                Some(row) => {
                    q.last_submitted_at = Some(harness_core::clock::now_utc());
                    vec![row]
                }
                None => std::mem::take(&mut q.pending),
            };
            Ok(q.steering.clone())
        })?
    }

    pub(super) fn finish_steering(
        &self,
        id: &str,
        batch: &[Queued],
        sent: bool,
    ) -> Result<(), String> {
        self.change(id, |q| {
            if q.steering != batch {
                return Err::<(), String>("The steering request changed.".into());
            }
            let rows = std::mem::take(&mut q.steering);
            if !sent {
                q.pending.splice(0..0, rows);
            }
            Ok(())
        })??;
        self.changed.notify_waiters();
        Ok(())
    }

    pub(super) fn check_limits(q: &WaitingInbox) -> Result<(), String> {
        if q.pending.iter().any(|m| m.legacy_limits.is_some()) {
            return Err("This queue has an old assignment with retired limits. Take it back and review it before sending again.".into());
        }
        Ok(())
    }

    pub(super) fn claim(q: &mut WaitingInbox) -> Vec<Queued> {
        if !q.claimed.is_empty() || !q.steering.is_empty() {
            return Vec::new();
        }
        q.claimed = std::mem::take(&mut q.pending);
        q.claimed.clone()
    }

    pub(super) fn claim_pending(&self, id: &str) -> Result<Vec<Queued>, String> {
        self.change(id, |q| {
            Self::check_limits(q)?;
            Ok(Self::claim(q))
        })?
    }

    pub(super) fn acknowledge(&self, id: &str, batch: &[Queued]) -> Result<(), String> {
        self.change(id, |q| {
            if q.claimed == batch {
                q.claimed.clear();
            }
        })
    }

    pub(super) fn push(&self, id: &str, message: Queued) -> Result<(), String> {
        self.change(id, |q| {
            q.last_submitted_at = Some(harness_core::clock::now_utc());
            q.pending.push(message);
        })?;
        self.changed.notify_waiters();
        Ok(())
    }

    pub(super) fn prepend(&self, id: &str, batch: Vec<Queued>) -> Result<(), String> {
        self.change(id, |q| {
            if q.claimed == batch {
                q.claimed.clear();
            }
            q.pending.splice(0..0, batch);
        })
    }

    pub(super) fn take(&self, id: &str) -> Result<Vec<Queued>, String> {
        self.change(id, |q| std::mem::take(&mut q.pending))
    }

    pub(super) fn next_batch(&self, controls: &Controls) -> Result<Vec<Queued>, String> {
        self.change(&controls.id, |q| {
            if controls.hub.on_hold()
                || controls.stopped.load(Ordering::SeqCst)
                || q.pending.is_empty()
                || Self::check_limits(q).is_err()
                || !q.claimed.is_empty()
                || !q.steering.is_empty()
            {
                controls.scheduled.store(false, Ordering::SeqCst);
                Vec::new()
            } else {
                Self::claim(q)
            }
        })
    }

    pub(super) fn remove(
        &self,
        id: &str,
        index: usize,
        revision: u32,
    ) -> Result<Option<Queued>, String> {
        self.change(id, |q| {
            (q.revision == revision && index < q.pending.len()).then(|| q.pending.remove(index))
        })
    }

    pub(super) fn check_idle(&self, id: &str) -> Result<(), String> {
        let q = self.load(id)?;
        if !q.claimed.is_empty() || !q.steering.is_empty() {
            return Err("Review the unconfirmed delivery first.".into());
        }
        if !q.pending.is_empty() {
            return Err(
                "Choose Send now, edit or remove waiting messages first. Your draft is saved."
                    .into(),
            );
        }
        Ok(())
    }

    pub(super) fn texts(&self, id: &str) -> Result<Vec<String>, String> {
        self.snapshot(id).map(|(texts, _)| texts)
    }

    pub(super) fn snapshot(&self, id: &str) -> Result<(Vec<String>, u32), String> {
        let queue = self.load(id)?;
        let texts = queue
            .pending
            .into_iter()
            .map(|message| message.text)
            .collect();
        Ok((texts, queue.revision))
    }

    pub(super) fn uncertain(&self, id: &str) -> Result<Option<Vec<Queued>>, String> {
        let q = self.load(id)?;
        Ok(if q.claimed.is_empty() {
            (!q.steering.is_empty()).then_some(q.steering)
        } else {
            Some(q.claimed)
        })
    }

    pub(super) fn resume(&self, id: &str, guidance: &str) -> Result<Vec<Queued>, String> {
        const RECONCILE: &str = "Resume after my pause. Re-read the current files and diff, preserve my edits, and check worker status. Reconcile the plan with all the following messages before continuing. Repeat checks affected by changes since the pause.";
        self.change(id, |q| {
            if !q.claimed.is_empty() || !q.steering.is_empty() {
                return Err("Review the unconfirmed delivery first.".into());
            }
            Self::check_limits(q)?;
            let message = |text: &str| Queued {
                legacy_limits: None,
                text: text.into(),
                attachments: Vec::new(),
            };
            q.pending.insert(0, message(RECONCILE));
            if !guidance.trim().is_empty() {
                q.last_submitted_at = Some(harness_core::clock::now_utc());
                q.pending.push(message(guidance.trim()));
            }
            Ok(Self::claim(q))
        })?
    }
}

#[tauri::command]
pub async fn dismiss_delivery(
    threads: Shared<'_>,
    id: String,
    items: Vec<Queued>,
    again: Option<bool>,
) -> Result<(), String> {
    resolve_delivery(&threads, &id, &items, again.unwrap_or(false)).await
}

pub(super) async fn resolve_delivery(
    threads: &Threads,
    id: &str,
    items: &[Queued],
    again: bool,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    let controls = threads.activate(id).await?;
    if controls.busy() {
        return Err("Wait for this turn to finish.".into());
    }
    let Some(batch) = threads.queued.uncertain(id)? else {
        return Ok(());
    };
    if batch.len() != items.len()
        || batch
            .iter()
            .zip(items)
            .any(|(a, b)| a.text != b.text || a.attachments != b.attachments)
    {
        return Err("The waiting messages changed.".into());
    }
    if again {
        threads.check_hold(id)?;
        threads.admit_existing(id)?;
    }
    threads.queued.change(id, |q| {
        if q.claimed == batch {
            q.claimed.clear();
        } else if q.claimed.is_empty() && q.steering == batch {
            q.steering.clear();
        } else {
            return Err::<(), String>("The waiting messages changed.".into());
        }
        if again {
            q.pending.splice(0..0, batch);
        }
        Ok(())
    })??;
    if again {
        threads.send_waiting(controls)?;
    }
    if let Some(notify) = threads.deps().notify {
        notify(id);
    }
    Ok(())
}

impl Threads {
    pub(super) fn stop_and_restore(&self, id: &str) -> Result<Vec<Queued>, String> {
        let Some(active) = self.controls(id) else {
            return Ok(Vec::new());
        };
        active.stopped.store(true, Ordering::SeqCst);
        active.inbox.changed.notify_waiters();
        let waiting = self.queued.take(&active.id);
        if let Some(worker) = active.hub.state().blocked.and_then(|block| block.worker) {
            let _ = active.workers.stop(&worker);
        }
        active.canceller.cancel();
        waiting
    }

    pub(super) fn send_waiting(&self, controls: Arc<Controls>) -> Result<(), String> {
        let id = &controls.id;
        if controls.busy() || controls.hub.on_hold() || controls.stopped.load(Ordering::SeqCst) {
            return Ok(());
        }
        let waiting = self.queued.claim_pending(id)?;
        if waiting.is_empty() {
            return Ok(());
        }
        // Sent by hand, so nothing is left to send by itself later.
        self.deferred.remove(id);
        self.schedule(controls, waiting);
        Ok(())
    }
}

/// Keeps a message in its idle thread until `at`, such as when the account's limit starts over.
#[tauri::command]
pub async fn send_later(
    threads: Shared<'_>,
    id: String,
    message: String,
    attachments: Vec<MediaFile>,
    at: u64,
) -> Result<(), String> {
    let _admission = threads.admission.lock().await;
    threads.check_hold(&id)?;
    threads.defer_until(&id, &message, &attachments, at)
}

#[tauri::command]
pub async fn send_message(
    squad: Option<harness_contracts::SquadSelection>,
    threads: Shared<'_>,
    id: String,
    message: String,
    attachments: Option<Vec<MediaFile>>,
    other: Option<bool>,
    reply: Option<harness_contracts::ProjectReply>,
) -> Result<(), String> {
    crate::projects::user_wrote(&threads, &id);
    use harness_core::projects::{squad::Pending, tools::Submission};
    let mut message = message;
    let home = &threads.deps().home;
    let pending = match squad {
        Some(_) if reply.is_some() || message.trim().is_empty() => {
            return Err("SQUAD_INVALID: Send a new project message.".into());
        }
        Some(selection) => Some(Pending::prepare(home, &id, selection)?),
        None => None,
    };
    let submission = match (reply, &pending) {
        (None, Some(pending)) => Some(Submission::squad(home, &id, &mut message, pending)?),
        (Some(reply), _) => Some(Submission::reply(home, &id, &mut message, reply)?),
        (None, None) => Submission::begin(home, &id, &message)?,
    };
    threads
        .send_now(id, message, attachments.unwrap_or_default(), other, None)
        .await?;
    let receipt = submission.map(Submission::accepted).transpose();
    if let Some(pending) = pending {
        pending.commit();
    }
    receipt?;
    Ok(())
}

impl Threads {
    /// Sends now, into the running turn or in the queue, as the thread stands.
    pub(super) async fn send_now(
        &self,
        id: String,
        message: String,
        attachments: Vec<MediaFile>,
        other: Option<bool>,
        chat: Option<String>,
    ) -> Result<(), String> {
        let threads = self;
        let admission = threads.admission.lock().await;
        threads.check_hold(&id)?;
        if let Some(chat) = &chat {
            threads.check_relay(chat, &id).await?;
        }
        if threads.defer_if_busy(&id, &message, &attachments)? {
            return Ok(());
        }
        let controls = threads.activate(&id).await?;
        if !controls.busy() {
            threads.queued.check_idle(&id)?;
        }
        let changing = controls.choice.peek().is_some();
        if attachments.is_empty() && !changing {
            controls.workers.set_aside(&message);
            if controls.active()
                && !other.unwrap_or(false)
                && controls
                    .workers
                    .answer_aside(&message, &controls.hub.state())?
                    .is_some()
            {
                // The question has already been accepted. Do not retry it on a metadata error.
                if let Err(error) = controls.inbox.change(&id, |q| {
                    q.last_submitted_at = Some(harness_core::clock::now_utc());
                }) {
                    harness_core::log::note(format!("Could not save side question time: {error}"));
                }
                if let Some(notify) = &threads.deps().notify {
                    notify(&id);
                }
                return Ok(());
            }
        }
        if controls.busy() {
            let steer = (threads.deps().settings.threads.follow_up == FollowUp::Steer)
                != other.unwrap_or(false);
            let row = Queued {
                legacy_limits: None,
                text: message,
                attachments,
            };
            let batch = if steer && !changing {
                threads.queued.start_steering(&id, Some(row.clone()))?
            } else {
                Vec::new()
            };
            if batch.is_empty() {
                threads.queued.push(&id, row)?;
                drop(admission);
            } else {
                drop(admission);
                let injected = controls
                    .steerer
                    .steer_batch(vec![row.text], row.attachments)
                    .await?;
                threads.queued.finish_steering(&id, &batch, injected)?;
            }
            let _admission = threads.admission.lock().await;
            threads.admit_existing(&id)?;
            threads.send_waiting(threads.activate(&id).await?)?;
            if let Some(notify) = &threads.deps().notify {
                notify(&id);
            }
            return Ok(());
        }
        threads.run_turn_with(controls, message, attachments)
    }
}
