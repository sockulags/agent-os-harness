//! Clocks that report a stalled thread and stop an idle agent.
use super::*;

impl Threads {
    /// Alert once per stall. A timeout never answers a question.
    pub fn watch_clock(self: &Arc<Self>, app: AppHandle) {
        let threads = Arc::clone(self);
        let minutes = threads.deps().settings.threads.stall_minutes;
        if minutes == 0 {
            return;
        }
        let every = Duration::from_secs(minutes.saturating_mul(10));
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(every);
            let mut seen = HashMap::new();
            loop {
                tick.tick().await;
                for controls in threads.all() {
                    let id = controls.id.clone();
                    if !controls.active() && !seen.contains_key(&id) {
                        continue;
                    }
                    let stalled_seen = seen.remove(&id);
                    let Ok(view) = open_view(&threads, id.clone()).await else {
                        continue;
                    };
                    // A stall shows once per quiet stretch: the view refreshes and the user hears it.
                    let stall = view.stalled.then(|| {
                        format!("{id}@{}", view.last_activity_at.clone().unwrap_or_default())
                    });
                    if stall.is_some() && stall != stalled_seen {
                        let _ = app.emit(CHANGED, id.clone());
                        stalled_notice(&app, &view);
                    } else if stall.is_none() && stalled_seen.is_some() {
                        let _ = app.emit(CHANGED, id.clone());
                    }
                    if let Some(stamp) = stall {
                        seen.insert(id, stamp);
                    }
                }
            }
        });
    }

    /// Spec 28: stops the open thread's agent once it has been idle long enough.
    pub fn watch_idle(self: &Arc<Self>) {
        let threads = Arc::clone(self);
        let idle = threads.deps().settings.agents.idle_stop_seconds.max(4);
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(idle / 4));
            loop {
                tick.tick().await;
                for controls in threads.all() {
                    if let Ok(mut session) = controls.session.try_lock()
                        && let Some(session) = session.as_mut()
                    {
                        session.stop_if_idle(Instant::now()).await;
                    }
                }
            }
        });
    }
}
