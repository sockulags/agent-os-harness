use super::*;
use harness_contracts::{ProjectDraft, ThreadEvent};
use harness_core::projects as store;

fn join(deps: &SessionDeps, thread: &str, project: &str, chat: bool) {
    let member = harness_contracts::ProjectMember {
        project: project.into(),
        chat,
    };
    deps.store()
        .update_meta(thread, |meta| meta.member = Some(member))
        .unwrap();
}

fn project(deps: &SessionDeps, name: &str) -> harness_contracts::Project {
    let chat = thread(deps, name);
    let made = store::create(&deps.home, name, "", &chat).unwrap();
    join(deps, &chat, &made.id, true);
    made
}

fn member(deps: &SessionDeps, project: &str, title: &str) -> String {
    let id = thread(deps, title);
    join(deps, &id, project, false);
    id
}

#[tokio::test]
async fn a_project_without_a_usable_agent_leaves_nothing_behind() {
    let (home, deps, threads) = test_threads().await;
    let draft = ProjectDraft {
        name: "Shop".into(),
        about: String::new(),
        provider: "fake".into(),
        choice: ThreadChoice::default(),
    };
    assert!(threads.create_project(draft).await.is_err());
    assert!(store::load(home.path()).unwrap().is_empty());
    assert!(deps.store().list().unwrap().is_empty());
}

#[tokio::test]
async fn a_chat_wakes_when_every_slot_is_busy_and_takes_none() {
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let controls = threads.activate(&made.chat).await.unwrap();
    controls.scheduled.store(true, Ordering::SeqCst);
    assert_eq!(threads.start_waits(None), None);
    for _ in 0..2 {
        assert_eq!(threads.start_waits(None), None);
        threads.preparing.lock().unwrap().push(Arc::new(None));
    }
    assert!(threads.start_waits(None).unwrap().contains("slots"));
    controls.scheduled.store(false, Ordering::SeqCst);
    assert!(matches!(
        threads.occupied(Some(&made.chat), &deps),
        Ok(Some(_))
    ));
}

#[tokio::test]
async fn news_is_found_for_ended_threads_of_the_right_project() {
    let (_home, deps, threads) = test_threads().await;
    let (shop, blog) = (project(&deps, "Shop"), project(&deps, "Blog"));
    let ended = member(&deps, &shop.id, "Fix the cart");
    let quiet = member(&deps, &blog.id, "Write a post");
    let alone = thread(&deps, "Alone");
    let mut ledger = deps.store().open(&ended).unwrap();
    for event in [
        ThreadEvent::UserMessage {
            text: "Go".into(),
            attachments: vec![],
        },
        ThreadEvent::AgentMessage {
            text: "The cart works".into(),
        },
        ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        },
    ] {
        ledger.append(event).unwrap();
    }
    let ids = [ended.clone(), quiet, alone, shop.chat.clone()];
    let news = threads.news(&ids);
    assert_eq!(news.keys().collect::<Vec<_>>(), [&shop.id]);
    assert!(store::news::message(&news[&shop.id]).contains("The cart works"));

    let mut all = threads.in_projects();
    all.sort();
    let mut expected = vec![ended, ids[1].clone(), shop.chat.clone(), blog.chat.clone()];
    expected.sort();
    assert_eq!(all, expected);
}

#[tokio::test]
async fn archiving_a_chat_takes_its_threads_along_and_restoring_brings_back_only_those() {
    let (home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let (open, before) = (
        member(&deps, &made.id, "Open"),
        member(&deps, &made.id, "Archived earlier"),
    );
    deps.store()
        .update_meta(&before, |meta| meta.archived = true)
        .unwrap();
    let archived = |id: &str| deps.store().meta(id).unwrap().archived;

    let controls = threads.activate(&open).await.unwrap();
    controls.scheduled.store(true, Ordering::SeqCst);
    assert!(
        threads
            .archive_project(&made.chat)
            .unwrap_err()
            .contains("Stop")
    );
    assert!(!archived(&made.chat) && !archived(&open));
    controls.scheduled.store(false, Ordering::SeqCst);

    threads.archive_project(&made.chat).unwrap();
    assert!(archived(&made.chat) && archived(&open));
    assert!(store::get(home.path(), &made.id).unwrap().archived);

    threads.restore_project(&made.chat).unwrap();
    assert!(!archived(&made.chat) && !archived(&open) && archived(&before));
    assert!(!store::get(home.path(), &made.id).unwrap().archived);
}

#[tokio::test]
async fn a_thread_moves_in_with_its_repository_and_out_again_without_waking_the_chat() {
    let (home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let folder = home.path().join("code");
    std::fs::create_dir(&folder).unwrap();
    assert!(
        std::process::Command::new("git")
            .current_dir(&folder)
            .args(["init", "-q"])
            .status()
            .unwrap()
            .success()
    );
    let place = folder.to_string_lossy().into_owned();
    let id = {
        let mut single = deps.store().create("Alone", "fake", Some(&place)).unwrap();
        let ended = ThreadEvent::TurnEnded {
            stop_reason: "end_turn".into(),
        };
        single.append(ended).unwrap();
        single.meta().id.clone()
    };
    let place = |id: &str| deps.store().meta(id).unwrap().member;

    let controls = threads.activate(&id).await.unwrap();
    controls.scheduled.store(true, Ordering::SeqCst);
    let busy = threads.move_thread(&id, Some(made.id.clone())).await;
    assert!(busy.unwrap_err().contains("Wait") && place(&id).is_none());
    controls.scheduled.store(false, Ordering::SeqCst);

    threads
        .move_thread(&id, Some(made.id.clone()))
        .await
        .unwrap();
    assert!(place(&id).is_some_and(|member| member.project == made.id && !member.chat));
    let known = store::get(home.path(), &made.id).unwrap();
    assert_eq!(known.repositories.len(), 1);
    let news = threads
        .news(std::slice::from_ref(&id))
        .remove(&made.id)
        .unwrap();
    assert!(store::news::unheard(&known, news).is_empty());

    assert!(threads.move_thread(&made.chat, None).await.is_err());
    assert!(threads.move_thread(&id, Some("gone".into())).await.is_err());
    threads.move_thread(&id, None).await.unwrap();
    assert!(place(&id).is_none());
    assert!(store::get(home.path(), &made.id).unwrap().told.is_empty());
}

#[tokio::test]
async fn the_user_hears_once_when_the_last_thread_of_a_project_is_done() {
    let (home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let (first, second) = (
        member(&deps, &made.id, "First"),
        member(&deps, &made.id, "Second"),
    );
    std::fs::write(home.path().join("settings.json"), "{}").unwrap();
    let place = |id: &str| deps.store().meta(id).unwrap().member.unwrap();
    let wrote = |text: String| {
        let mut chat = deps.store().open(&made.chat).unwrap();
        let attachments = Vec::new();
        chat.append(ThreadEvent::UserMessage { text, attachments })
            .unwrap();
        deps.store().entries(&made.chat).unwrap()
    };
    assert!(threads.finishes_quietly(&first, &place(&first), &[]));

    let controls = threads.activate(&second).await.unwrap();
    controls.scheduled.store(true, Ordering::SeqCst);
    let chat = place(&made.chat);
    let news = wrote(format!("{} First is done", store::news::OPENING));
    assert!(threads.finishes_quietly(&made.chat, &chat, &news));
    controls.scheduled.store(false, Ordering::SeqCst);
    assert!(!threads.finishes_quietly(&made.chat, &chat, &news));
    controls.scheduled.store(true, Ordering::SeqCst);
    let asked = wrote("How far are you?".into());
    assert!(!threads.finishes_quietly(&made.chat, &chat, &asked));
}

#[tokio::test]
async fn a_scheduled_message_waits_for_a_busy_chat() {
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    assert_eq!(threads.chat_waits(&made.id, false), None);
    let controls = threads.activate(&made.chat).await.unwrap();
    controls.scheduled.store(true, Ordering::SeqCst);
    assert!(
        threads
            .chat_waits(&made.id, false)
            .unwrap()
            .contains("busy")
    );
    let sent = threads.send_scheduled(&made.id, &schedule(false)).await;
    assert!(sent.unwrap_err().contains("busy"));
}

fn schedule(by_agent: bool) -> harness_contracts::ScheduledThread {
    let row = serde_json::json!({
        "id": "s1", "enabled": true, "provider": "", "project": null, "time": "08:00", "days": [1],
        "message": "Look at the pull requests", "byAgent": by_agent, "handled": "", "lastRun": null,
        "choice": harness_contracts::ThreadChoice::default(),
    });
    serde_json::from_value(row).unwrap()
}

#[tokio::test]
async fn an_agents_schedule_never_starts_a_chat_that_waits_for_the_user() {
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    store::change(&deps.home, &made.id, |project| {
        project.paused = true;
        Ok(())
    })
    .unwrap();
    let sent = threads.send_scheduled(&made.id, &schedule(true)).await;
    assert!(sent.unwrap_err().contains("until you write"));
    assert!(store::get(&deps.home, &made.id).unwrap().paused);
}

#[tokio::test]
async fn an_agents_schedule_counts_as_a_turn_and_stops_at_the_limit() {
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let limit = deps.settings.threads.project_turns;
    let turns = || store::get(&deps.home, &made.id).unwrap().own_turns;
    let set = |turns| {
        store::change(&deps.home, &made.id, |project| {
            project.own_turns = turns;
            Ok(())
        })
        .unwrap();
    };
    set(limit);
    let mut row = schedule(true);
    row.in_project = Some(made.id.clone());
    assert!(
        threads
            .schedule_waits(&row)
            .unwrap()
            .contains("until you write")
    );
    assert!(threads.send_scheduled(&made.id, &row).await.is_err());
    row.by_agent = false;
    assert_eq!(threads.schedule_waits(&row), None);
    set(limit - 1);
    row.by_agent = true;
    threads.send_scheduled(&made.id, &row).await.unwrap();
    assert_eq!(turns(), limit);
}

#[tokio::test]
async fn the_chat_cannot_lead_a_thread_with_more_trust() {
    use harness_contracts::Trust;
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let id = member(&deps, &made.id, "Moved in");
    let trust = |id: &str, trust| {
        deps.store()
            .update_meta(id, |meta| meta.trust = trust)
            .unwrap();
    };
    trust(&made.chat, Trust::Ask);
    let sent = threads
        .send_from_chat(made.chat.clone(), id.clone(), "Do it".into())
        .await;
    assert!(sent.unwrap_err().contains("more trust"));
    trust(&made.chat, Trust::Standard);
    // A choice that waits for the next turn counts already.
    let controls = threads.activate(&id).await.unwrap();
    controls.choice.set(ThreadChoice {
        trust: Trust::Full,
        ..Default::default()
    });
    let sent = threads
        .send_from_chat(made.chat.clone(), id.clone(), "Do it".into())
        .await;
    assert!(sent.unwrap_err().contains("more trust"));
    trust(&made.chat, Trust::Full);
    threads
        .send_from_chat(made.chat.clone(), id, "Do it".into())
        .await
        .unwrap();
}

#[tokio::test]
async fn a_thread_tells_the_user_itself_when_its_chat_hears_nothing() {
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let id = member(&deps, &made.id, "First");
    let place = deps.store().meta(&id).unwrap().member.unwrap();
    assert!(threads.finishes_quietly(&id, &place, &[]));
    // A message whose turn failed before the agent got it waits for the user.
    threads
        .queued
        .start_prompt(&made.chat, message("News"))
        .unwrap();
    assert!(!threads.finishes_quietly(&id, &place, &[]));
}

#[tokio::test]
async fn project_mode_follows_the_chat_but_never_changes_an_independent_choice() {
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let other = project(&deps, "Other");
    let id = member(&deps, &made.id, "Managed");
    let independent = member(&deps, &made.id, "Imported");
    let selected = |id: &str| deps.store().meta(id).unwrap().trust;
    let pick = |trust| {
        deps.store()
            .update_meta(&made.chat, |m| m.trust = trust)
            .unwrap()
    };
    store::change(&deps.home, &made.id, |project| {
        project.inherited_trust.insert(id.clone(), Trust::Standard);
        Ok(())
    })
    .unwrap();
    deps.store()
        .update_meta(&id, |m| m.model = Some("keep".into()))
        .unwrap();
    for trust in [Trust::Full, Trust::Ask, Trust::Standard] {
        pick(trust);
        threads.check_relay(&made.chat, &id).await.unwrap();
        assert_eq!(selected(&id), trust);
        assert_eq!(
            deps.store().meta(&id).unwrap().model.as_deref(),
            Some("keep")
        );
        assert!(threads.check_relay(&other.chat, &id).await.is_err());
    }
    pick(Trust::Full);
    threads.check_relay(&made.chat, &independent).await.unwrap();
    assert_eq!(selected(&independent), Trust::Standard);
    threads.record_trust_choice(&id, Trust::Ask).unwrap();
    deps.store()
        .update_meta(&id, |m| m.trust = Trust::Ask)
        .unwrap();
    for trust in [Trust::Ask, Trust::Full] {
        pick(trust);
        threads.check_relay(&made.chat, &id).await.unwrap();
        assert_eq!(selected(&id), Trust::Ask);
    }
}

#[tokio::test]
async fn pending_promotion_never_authorizes_a_running_chat_or_steers_a_stronger_turn() {
    let (_home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let id = member(&deps, &made.id, "Worker");
    let chat = threads.activate(&made.chat).await.unwrap();
    chat.scheduled.store(true, Ordering::SeqCst);
    chat.choice.set(ThreadChoice {
        trust: Trust::Full,
        ..Default::default()
    });
    let worker = threads.activate(&id).await.unwrap();
    worker
        .apply_picker(ThreadChoice {
            trust: Trust::Full,
            ..Default::default()
        })
        .await
        .unwrap();
    assert!(threads.check_relay(&made.chat, &id).await.is_err());
    worker.scheduled.store(true, Ordering::SeqCst);
    worker.choice.set(ThreadChoice {
        trust: Trust::Ask,
        ..Default::default()
    });
    assert!(threads.check_relay(&made.chat, &id).await.is_err());
    assert_eq!(worker.hub.trust(), Trust::Full);
    assert_eq!(worker.choice.peek().unwrap().trust, Trust::Ask);
}

#[tokio::test]
async fn a_handoff_is_news_while_its_thread_still_works() {
    let (home, deps, threads) = test_threads().await;
    let made = project(&deps, "Shop");
    let from = member(&deps, &made.id, "Settings");
    let controls = threads.activate(&from).await.unwrap();
    controls.scheduled.store(true, Ordering::SeqCst);
    assert!(threads.news(std::slice::from_ref(&from)).is_empty());
    let row = serde_json::json!({"id": "h1", "from": from, "title": "Dictation", "at": "", "to": null, "brief": "x"});
    store::change(home.path(), &made.id, |project| {
        project.handoffs = vec![serde_json::from_value(row).unwrap()];
        Ok(())
    })
    .unwrap();
    let news = threads.news(&[]).remove(&made.id).unwrap();
    assert!(store::news::message(&news).contains("hands over h1: Dictation"));
    let known = store::change(home.path(), &made.id, |project| {
        store::news::tell(project, &news);
        Ok(project.clone())
    })
    .unwrap();
    assert!(store::news::unheard(&known, news).is_empty() && threads.news(&[]).is_empty());
}
