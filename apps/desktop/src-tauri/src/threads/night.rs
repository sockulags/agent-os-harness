use super::*;
mod restart;
use chrono::{DateTime, Local, NaiveTime, TimeZone};

#[cfg(windows)]
mod power;

#[cfg(not(windows))]
mod power {
    pub fn during_work(_: std::time::Duration) -> Option<()> {
        None
    }
}

pub(super) struct Night {
    pub(super) reserve: u8,
    pub(super) stop: Option<DateTime<Local>>,
}

pub(super) fn request(text: &str) -> Result<Option<Night>, String> {
    parse(text.trim(), Local::now())
}

fn parse(text: &str, now: DateTime<Local>) -> Result<Option<Night>, String> {
    let lower = text.to_lowercase();
    if lower.starts_with("jag går och lägger mig.")
        || lower.starts_with("nattarbete:")
        || lower.starts_with("i'm going to bed.")
    {
        return Ok(Some(Night {
            reserve: 0,
            stop: None,
        }));
    }
    let mut parts = lower.split_whitespace();
    if parts.next() != Some("/night") {
        return Ok(None);
    }
    let mut parts = parts.peekable();
    let time = if matches!(parts.peek(), Some(&"until" | &"till")) {
        parts.next();
        Some(
            parts
                .next()
                .and_then(|value| NaiveTime::parse_from_str(value, "%H:%M").ok())
                .ok_or("Use /night until HH:MM followed by the assignment.")?,
        )
    } else {
        None
    };
    let reserve = if let Some(value) = parts
        .peek()
        .and_then(|part| part.strip_prefix("--reserve="))
    {
        let n = value
            .trim_end_matches('%')
            .parse::<u8>()
            .ok()
            .filter(|n| (1..=99).contains(n))
            .ok_or("Quota reserve must be between 1% and 99%.")?;
        parts.next();
        n
    } else {
        0
    };
    if parts.next().is_none() {
        return Err("Describe the night assignment.".into());
    }
    let Some(time) = time else {
        return Ok(Some(Night {
            reserve,
            stop: None,
        }));
    };
    let mut day = now.date_naive();
    if time <= now.time() {
        day = day.succ_opt().ok_or("Invalid date")?;
    }
    let stop = Local
        .from_local_datetime(&day.and_time(time))
        .earliest()
        .ok_or("This local time does not exist on the selected day.")?;
    Ok(Some(Night {
        reserve,
        stop: Some(stop),
    }))
}

async fn execute(session: &mut ThreadSession, controls: &Controls, input: Option<Vec<Queued>>) {
    let follow = match input {
        Some(next) => {
            if controls.stopped.load(Ordering::SeqCst) || controls.hub.on_hold() {
                controls.running.store(false, Ordering::SeqCst);
                if let Err(error) = controls.inbox.prepend(&controls.id, next) {
                    eprintln!("Waiting messages: {error}");
                }
                return;
            }
            let inbox = controls.inbox.clone();
            let id = controls.id.clone();
            let batch = next.clone();
            session.on_delivery(move || {
                if let Err(error) = inbox.acknowledge(&id, &batch) {
                    eprintln!("Delivery receipt: {error}");
                }
            });
            let result = session
                .send_batch(
                    &next.iter().map(|m| m.text.clone()).collect::<Vec<_>>(),
                    next.iter().flat_map(|m| m.attachments.clone()).collect(),
                )
                .await;
            result
                .is_ok_and(|outcome| outcome.stop_reason == "end_turn" && outcome.missing.is_some())
        }
        None => true,
    };
    if follow {
        session.follow_reviews(&controls.stopped).await;
    }
}

async fn overnight(session: &mut ThreadSession, controls: &Controls, input: Option<Vec<Queued>>) {
    execute(session, controls, input).await;
    // A worker can outlive the main agent's turn. The deadline must still cover it.
    while !controls.stopped.load(Ordering::SeqCst) && !controls.hub.on_hold() {
        let ids = controls
            .workers
            .all()
            .into_iter()
            .filter(|row| !row.state.finished())
            .map(|row| row.id)
            .collect::<Vec<_>>();
        if ids.is_empty() {
            break;
        }
        let changed = controls.inbox.changed.notified();
        tokio::pin!(changed);
        changed.as_mut().enable();
        if !controls
            .inbox
            .texts(&controls.id)
            .is_ok_and(|rows| rows.is_empty())
        {
            return;
        }
        tokio::select! {
            _=controls.workers.wait(&ids)=>{},
            ()=&mut changed=>{},
        }
    }
    session.drain_checks().await;
}

async fn timed(
    session: &mut ThreadSession,
    controls: &Controls,
    input: Option<Vec<Queued>>,
    deadline: DateTime<Local>,
    interval: Duration,
) {
    {
        let pause = session.deadline_pause();
        let work = overnight(session, controls, input);
        tokio::pin!(work);
        let expired = async {
            while let Ok(remaining) = (deadline - Local::now()).to_std() {
                tokio::time::sleep(remaining.min(interval)).await;
            }
        };
        tokio::select! {
            biased;
            () = &mut work => return,
            () = expired => {}
        }
        controls.stopped.store(true, Ordering::SeqCst);
        if let Err(error) = pause() {
            eprintln!("Night pause: {error}");
        }
        controls.cards.interrupt();
        controls.canceller.cancel();
        let grace = Duration::from_secs(controls.workers.settings().workers.wait_seconds);
        let stop_main = async {
            if tokio::time::timeout(grace, &mut work).await.is_err() {
                controls.canceller.stop_process().await;
                work.await;
            }
        };
        let (_, result) = tokio::join!(stop_main, controls.workers.stop_all());
        if let Err(error) = result {
            eprintln!("Night stop: {error}");
        }
    }
    session.drain_checks().await;
    if let Err(error) = session.save_hold(true) {
        eprintln!("Night pause: {error}");
    }
}

impl Threads {
    pub(super) fn run_turn_with(
        &self,
        controls: Arc<Controls>,
        message: String,
        attachments: Vec<MediaFile>,
        night: Option<Night>,
    ) -> Result<(), String> {
        let batch = self.queued.start_prompt(
            &controls.id,
            Queued {
                night: night.as_ref().map(Night::saved),
                text: message,
                attachments,
            },
        )?;
        self.schedule(controls, Some(batch), night);
        Ok(())
    }

    pub(super) fn schedule(
        &self,
        controls: Arc<Controls>,
        mut input: Option<Vec<Queued>>,
        policy: Option<Night>,
    ) {
        let mut policy = policy;
        controls.apply_policy(&mut policy, input.as_deref().unwrap_or_default());
        controls.stopped.store(false, Ordering::SeqCst);
        controls.scheduled.store(true, Ordering::SeqCst);
        controls.running.store(input.is_some(), Ordering::SeqCst);
        let queued = Arc::clone(&self.queued);
        let deps = self.deps();
        let interval = Duration::from_secs(deps.settings.resources.sample_seconds.max(1));
        let notify = deps.notify;
        tauri::async_runtime::spawn(async move {
            let mut guard = controls.session.lock().await;
            let Some(session) = guard.as_mut() else {
                return;
            };
            let mut awake = None;
            loop {
                let night = policy.as_ref();
                if night.is_some() && awake.is_none() {
                    awake = power::during_work(interval);
                }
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
                let next = input.take();
                if let Some(deadline) = night.as_ref().and_then(|request| request.stop) {
                    if deadline <= Local::now() {
                        controls.stopped.store(true, Ordering::SeqCst);
                        controls.running.store(false, Ordering::SeqCst);
                        controls.hub.hold(true);
                        if let Err(error) = session.save_hold(true) {
                            eprintln!("Night pause: {error}");
                        }
                        if let Err(error) = queued.prepend(&controls.id, next.unwrap_or_default()) {
                            eprintln!("Night queue: {error}");
                        }
                    } else {
                        timed(session, &controls, next, deadline, interval).await;
                    }
                } else if night.is_some() {
                    overnight(session, &controls, next).await;
                } else {
                    execute(session, &controls, next).await;
                }
                session.clear_delivery();
                // Decide whether to release the slot under the same lock as enqueue.
                let waiting = {
                    let waiting = queued.next_batch(&controls).unwrap_or_else(|error| {
                        eprintln!("Waiting messages: {error}");
                        controls.scheduled.store(false, Ordering::SeqCst);
                        Vec::new()
                    });
                    if waiting.is_empty() {
                        if !controls.stopped.load(Ordering::SeqCst)
                            && queued.check_idle(&controls.id).is_ok()
                            && let Err(error) = session.archive_after_reply()
                        {
                            eprintln!("Could not archive thread: {error}");
                        }
                        break;
                    }
                    waiting
                };
                controls.apply_policy(&mut policy, &waiting);
                input = Some(waiting);
            }
            drop(guard);
            if let Some(notify) = notify {
                notify(&controls.id);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_explicit_requests_start_night_work_and_deadlines_use_local_time() {
        let now = Local.with_ymd_and_hms(2026, 12, 14, 23, 30, 0).unwrap();
        let read = |s| parse(s, now);
        assert!(read("Explain /night").unwrap().is_none());
        assert!(
            read("Jag går och lägger mig. Genomför planen.")
                .unwrap()
                .is_some()
        );
        assert!(read("/night till 25:00 build").is_err());
        assert!(read("/night until 08:00").is_err());
        assert_eq!(
            read("/night until 08:00 --reserve=25% verify")
                .unwrap()
                .unwrap()
                .reserve,
            25
        );
        assert!(read("/night --reserve=100% verify").is_err());
        assert!(read("/night --reserve=10%").is_err());
        let next = read("/night until 08:00 run the tests")
            .unwrap()
            .unwrap()
            .stop
            .unwrap();
        assert_eq!(next, Local.with_ymd_and_hms(2026, 12, 15, 8, 0, 0).unwrap());
    }
}
