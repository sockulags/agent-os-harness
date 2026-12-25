use super::*;
use harness_contracts::{ProjectDraft, ThreadEvent};
use harness_core::projects as store;

fn thread(deps: &SessionDeps, title: &str) -> String {
    let made = deps.store().create(title, "fake", None).unwrap();
    made.meta().id.clone()
}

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
    assert_eq!(threads.schedule_waits(None), None);
    for _ in 0..2 {
        assert_eq!(threads.schedule_waits(None), None);
        threads.preparing.lock().unwrap().push(Arc::new(None));
    }
    assert!(threads.schedule_waits(None).unwrap().contains("slots"));
    assert_eq!(
        threads.occupied(Some(&made.chat), &deps).map(|_| ()),
        Ok(())
    );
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
