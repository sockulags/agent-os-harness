use super::*;
use harness_contracts::PendingDecision;
use std::collections::HashSet;

#[derive(Default)]
pub(super) struct Seen {
    status: Option<ThreadStatus>,
    cards: HashSet<String>,
    last_seq: u64,
}

impl Seen {
    fn foreground(&mut self, cards: HashSet<String>) {
        self.status = None;
        self.cards = cards;
    }

    fn background<'a>(
        &mut self,
        status: ThreadStatus,
        cards: &'a [PendingDecision],
        seq: u64,
    ) -> Vec<Option<&'a PendingDecision>> {
        // Worker and main-agent snapshots can arrive out of order.
        if seq < self.last_seq {
            return vec![];
        }
        self.last_seq = seq;
        let before = self.status.replace(status);
        let new = match status {
            ThreadStatus::Waiting => cards
                .iter()
                .filter(|card| !self.cards.contains(&card.id))
                .map(Some)
                .collect(),
            ThreadStatus::Running
            | ThreadStatus::Queued
            | ThreadStatus::Paused
            | ThreadStatus::Done => Vec::new(),
            _ if before.is_some_and(|previous| previous != status) => vec![None],
            _ => Vec::new(),
        };
        self.cards = cards.iter().map(|card| card.id.clone()).collect();
        new
    }
}

/// Spec 69 and 70: a Windows notification when a thread stops running and waits for Lucas, is
/// stuck, or is done, while the window is not in front. It says what happened in the thread's
/// own words, and a question with few options can be answered from it.
pub(super) fn notice(app: &AppHandle, id: &str) {
    let Some(threads) = app.try_state::<Arc<Threads>>() else {
        return;
    };
    let (store, enabled, buttons) = {
        let deps = threads
            .deps
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        (
            deps.store(),
            deps.settings.threads.notify,
            deps.settings.threads.notify_buttons as usize,
        )
    };
    let in_front = app
        .get_webview_window("main")
        .and_then(|window| window.is_focused().ok())
        .unwrap_or(false);
    if !enabled || in_front {
        let baseline = threads
            .controls(id)
            .map(|thread| thread.cards.pending_ids())
            .unwrap_or_default();
        threads
            .notices
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .entry(id.to_owned())
            .or_default()
            .foreground(baseline);
        threads
            .followed
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .forget();
        return;
    }
    let Ok(meta) = store.meta(id) else {
        return;
    };
    let mut followed = threads
        .followed
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let Ok(entries) = followed.entries(&store, id) else {
        return;
    };
    let Ok((key, _)) = RowKey::read(&threads, &store, id) else {
        return;
    };
    let mut row = sidebar::row(meta, entries, key.plan_revision, key.running, "");
    key.apply(&mut row);
    let pending = threads
        .notices
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .entry(id.to_owned())
        .or_default()
        .background(
            row.status,
            row.decisions.as_deref().unwrap_or_default(),
            entries.last().map_or(0, |entry| entry.seq),
        );
    for decision in pending {
        Notice::of(&row, entries, key.plan_revision, buttons, decision).show(app);
    }
}

/// What a notification says, and the answers it offers as buttons.
#[cfg_attr(not(windows), allow(dead_code))]
pub(super) struct Notice {
    thread: String,
    title: String,
    body: String,
    /// The open question's id and its options, when it has few enough to be buttons.
    pub(super) card: Option<(String, Vec<String>)>,
    /// A permission or a plan: the notification cannot show all of it, so it only leads there.
    pub(super) review: bool,
}

/// The first line of what needs a review, as written, and a sign when there is more.
fn opening(text: &str) -> String {
    let mut lines = text.lines().map(str::trim).filter(|line| !line.is_empty());
    let first = lines.next().unwrap_or_default();
    let kept: String = first.chars().take(159).collect();
    if kept.len() < first.len() || lines.next().is_some() {
        format!("{kept}…")
    } else {
        kept
    }
}

fn current_problem(
    entries: &[harness_contracts::LedgerEntry],
    plan_revision: u64,
    short: impl Fn(&str) -> String,
) -> String {
    use harness_contracts::ThreadEvent;
    for entry in entries.iter().rev().filter(|e| e.worker.is_none()) {
        match &entry.event {
            ThreadEvent::Error { message } => return format!("Stopped: {}", short(message)),
            ThreadEvent::UserMessage { .. }
            | ThreadEvent::RunEnded { .. }
            | ThreadEvent::TurnEnded { .. } => break,
            _ => {}
        }
    }
    harness_core::graph::project(entries, plan_revision)
        .into_iter()
        .flatten()
        .find(|node| node.status == "failed")
        .map_or_else(
            || "Check the latest result or pending message.".to_owned(),
            |node| format!("Task failed: {}", short(&node.task.text)),
        )
}

impl Notice {
    pub(super) fn of(
        row: &ThreadRow,
        entries: &[harness_contracts::LedgerEntry],
        plan_revision: u64,
        buttons: usize,
        decision: Option<&PendingDecision>,
    ) -> Self {
        use harness_contracts::ThreadEvent;
        let main = || entries.iter().rev().filter(|entry| entry.worker.is_none());
        let short = |text: &str| -> String {
            let line = text
                .lines()
                .map(|line| line.trim().trim_start_matches(['#', '*', '-', '>', ' ']))
                .find(|line| !line.is_empty())
                .unwrap_or_default()
                .replace(['*', '`'], "");
            if line.chars().count() > 160 {
                format!("{}…", line.chars().take(159).collect::<String>())
            } else {
                line
            }
        };
        let review = row.status == ThreadStatus::Waiting
            && decision.is_some_and(|decision| decision.review_in_thread);
        let (body, card) = match row.status {
            ThreadStatus::Waiting => match decision {
                Some(decision) if review => (opening(&decision.question), None),
                Some(decision) => (
                    short(&decision.question),
                    (!decision.options.is_empty() && decision.options.len() <= buttons)
                        .then(|| (decision.id.clone(), decision.options.clone())),
                ),
                None => ("Has a question for you".to_owned(), None),
            },
            ThreadStatus::Blocked => (
                "Verification is waiting for your attention.".to_owned(),
                None,
            ),
            ThreadStatus::Stuck if sidebar::interrupted(entries) => (
                "Harness closed before this work finished. Open the thread to continue.".into(),
                None,
            ),
            ThreadStatus::Stuck => (current_problem(entries, plan_revision, short), None),
            _ => (
                main()
                    .find_map(|entry| match &entry.event {
                        ThreadEvent::AgentMessage { text } if !text.trim().is_empty() => {
                            Some(short(text))
                        }
                        _ => None,
                    })
                    .unwrap_or_else(|| "Thread is idle".to_owned()),
                None,
            ),
        };
        Self {
            thread: row.meta.id.clone(),
            title: row.meta.title.clone(),
            body,
            card,
            review,
        }
    }

    /// On Windows a toast with the answers as buttons; a click on the toast itself opens the
    /// thread.
    #[cfg(windows)]
    fn show(self, app: &AppHandle) {
        use tauri_winrt_notification::Toast;
        let mut toast = Toast::new(&app.config().identifier)
            .title(&self.title)
            .text1(&self.body);
        if let Some((_, options)) = &self.card {
            for (index, option) in options.iter().enumerate() {
                toast = toast.add_button(option, &toast::action(index));
            }
        }
        if self.review {
            // Not an answer, so the click opens the thread.
            toast = toast.add_button("Review in thread", "review");
        }
        let app = app.clone();
        let thread = self.thread.clone();
        let toast = toast.on_activated(move |action| {
            match toast::answer(self.card.as_ref(), action.as_deref()) {
                Some((card, option)) => answer_from_notice(&app, thread.clone(), card, option),
                None => open_from_notice(&app, &thread),
            }
            Ok(())
        });
        if let Err(error) = toast.show() {
            harness_core::log::note(format!("notification failed: {error}"));
        }
    }

    #[cfg(not(windows))]
    fn show(self, app: &AppHandle) {
        use tauri_plugin_notification::NotificationExt;
        let _ = app
            .notification()
            .builder()
            .title(self.title)
            .body(self.body)
            .show();
    }
}

/// Spec 70: a click on a notification brings the window forward on that thread.
#[cfg_attr(not(windows), allow(dead_code))]
fn open_from_notice(app: &AppHandle, thread: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit(OPEN, thread.to_owned());
}

/// Spec 70: an answer picked on a notification, as if picked on the card.
#[cfg_attr(not(windows), allow(dead_code))]
fn answer_from_notice(app: &AppHandle, thread: String, card: String, answer: String) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(threads) = app.try_state::<Arc<Threads>>() else {
            return;
        };
        let threads = Arc::clone(&threads);
        if let Err(error) = answer_card_in(&threads, thread, card, answer).await {
            harness_core::log::note(format!("answer from the notification failed: {error}"));
        }
    });
}

/// Spec 71: the notification for a thread that seems stuck.
pub(super) fn stalled_notice(app: &AppHandle, view: &ThreadView) {
    let Some(threads) = app.try_state::<Arc<Threads>>() else {
        return;
    };
    if !threads.deps().settings.threads.notify {
        return;
    }
    let in_front = app
        .get_webview_window("main")
        .and_then(|window| window.is_focused().ok())
        .unwrap_or(false);
    if in_front {
        return;
    }
    let minutes = threads.deps().settings.threads.stall_minutes;
    Notice {
        thread: view.meta.id.clone(),
        title: view.meta.title.clone(),
        body: format!("Nothing has happened for {minutes} minutes. It may be stuck."),
        card: None,
        review: false,
    }
    .show(app);
}

/// Something a schedule or a watched pull request needs the user for.
pub(crate) fn automation_notice(app: &AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    let wanted = app
        .try_state::<Arc<Threads>>()
        .is_some_and(|threads| threads.deps().settings.threads.notify);
    if wanted {
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notice_names_the_current_failed_task_and_never_reuses_an_older_error() {
        use harness_contracts::{LedgerEntry, ThreadEvent};
        let entry = |event| LedgerEntry {
            seq: 0,
            at: String::new(),
            worker: None,
            event,
        };
        let mut events = vec![entry(ThreadEvent::Error {
            message: "old".into(),
        })];
        assert_eq!(current_problem(&events, 0, str::to_owned), "Stopped: old");
        events.push(entry(ThreadEvent::UserMessage {
            text: "new".into(),
            attachments: vec![],
        }));
        events.push(entry(ThreadEvent::TaskLinks {
            links: harness_core::graph::links(&serde_json::json!([
                {"id":"a","text":"Read the file","status":"failed"}
            ]))
            .unwrap(),
            plan_revision: Some(1),
        }));
        assert_eq!(
            current_problem(&events, 1, str::to_owned),
            "Task failed: Read the file"
        );
        assert_eq!(
            current_problem(&events, 2, str::to_owned),
            "Check the latest result or pending message."
        );
    }

    fn asked(question: &str, options: &[&str]) -> Notice {
        use harness_contracts::{LedgerEntry, ThreadEvent};
        let entries = [LedgerEntry {
            seq: 1,
            at: String::new(),
            worker: None,
            event: ThreadEvent::Card {
                plan_revision: None,
                id: "card".into(),
                question: question.into(),
                options: options.iter().map(|option| (*option).to_owned()).collect(),
                recommended: None,
                steps: vec![],
            },
        }];
        let meta = serde_json::from_value(serde_json::json!({
            "id": "t", "title": "Thread", "provider": "fake", "createdAt": ""
        }))
        .unwrap();
        let row = sidebar::row(meta, &entries, 0, true, "");
        let decision = row.decisions.as_ref().and_then(|cards| cards.first());
        assert!(decision.is_some());
        Notice::of(&row, &entries, 0, 3, decision)
    }

    #[test]
    fn a_permission_is_never_answered_from_a_notification_that_hides_part_of_it() {
        let options = ["Allow", "Refuse"];
        let many = asked(
            "The agent wants to run `rm *.log\nrm -rf ../releases`. Allow it?",
            &options,
        );
        assert!(many.review && many.card.is_none());
        assert_eq!(many.body, "The agent wants to run `rm *.log…");
        let long = asked(&format!("Run {}?", "å".repeat(300)), &options);
        assert!(long.card.is_none());
        assert_eq!(long.body.chars().count(), 160);
        let short = asked("The agent wants to run `git push`. Allow it?", &options);
        assert!(short.review && short.card.is_none());
        assert_eq!(short.body, "The agent wants to run `git push`. Allow it?");
    }

    #[test]
    fn an_ordinary_question_keeps_its_answers_on_the_notification() {
        let notice = asked("Which layout?", &["Compact", "Wide"]);
        assert!(!notice.review);
        assert_eq!(notice.card.unwrap().1, ["Compact", "Wide"]);
    }

    fn card(id: &str) -> PendingDecision {
        PendingDecision {
            id: id.into(),
            question: format!("Allow {id}?"),
            options: vec!["Allow".into(), "Refuse".into()],
            recommended: None,
            review_in_thread: true,
        }
    }

    #[test]
    fn first_background_permission_is_announced_even_if_work_started_in_front() {
        let mut seen = Seen::default();
        seen.foreground(HashSet::new());
        let a = card("A");
        let b = card("B");
        let both = [a.clone(), b.clone()];
        assert_eq!(
            seen.background(ThreadStatus::Waiting, &both, 2),
            vec![Some(&a), Some(&b)]
        );
        seen.foreground(HashSet::from(["A".into(), "B".into()]));
        assert!(seen.background(ThreadStatus::Waiting, &both, 3).is_empty());
    }

    #[test]
    fn second_permission_does_not_need_a_status_change_or_resurface_the_first_one() {
        let mut seen = Seen::default();
        let a = card("A");
        let b = card("B");
        let both = [a.clone(), b.clone()];
        assert!(seen.background(ThreadStatus::Running, &[], 1).is_empty());
        assert_eq!(
            seen.background(ThreadStatus::Waiting, std::slice::from_ref(&a), 2),
            vec![Some(&a)]
        );
        assert_eq!(
            seen.background(ThreadStatus::Waiting, &both, 3),
            vec![Some(&b)]
        );
        assert!(seen.background(ThreadStatus::Waiting, &both, 3).is_empty());
        assert!(
            seen.background(ThreadStatus::Waiting, std::slice::from_ref(&b), 4)
                .is_empty()
        );
        assert!(seen.background(ThreadStatus::Waiting, &both, 3).is_empty());
        assert!(seen.background(ThreadStatus::Waiting, &[b], 5).is_empty());
        assert_eq!(seen.background(ThreadStatus::Idle, &[], 6), vec![None]);
        assert!(seen.background(ThreadStatus::Idle, &[], 6).is_empty());
    }
}
