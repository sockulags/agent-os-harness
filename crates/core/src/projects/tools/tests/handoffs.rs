use super::*;

async fn hand(scene: &Scene, thread: &str, title: &str, messages: u64) -> Result<String, String> {
    let asked = json!({"title": title, "brief": "Reuse the field.\n\n- \"Stay\" clear of settings", "messages": messages});
    scene.call(thread, "hand_off", asked).await
}

#[tokio::test]
async fn work_from_a_thread_reaches_another_with_the_users_own_words() {
    let scene = Scene::new();
    let home = scene.home.path();
    let (from, owner) = (
        thread(home, "Split settings", &scene.project, false),
        thread(home, "Message field", &scene.project, false),
    );
    for text in ["Yes, split it", "I also want\n\ndictation"] {
        let sent = Submission::begin(home, &from, text).unwrap().unwrap();
        scene.input(&from, text, false);
        sent.accepted().unwrap();
    }
    // A relay is not the user's words, however late it comes.
    scene.input(&from, &format!("{FROM_CHAT}\n\nGo on"), false);
    let done = hand(&scene, &from, "Add dictation", 1).await.unwrap();
    assert!(done.contains("h1") && done.contains("now"), "{done}");
    let again = hand(&scene, &from, "add dictation", 1).await;
    assert!(again.unwrap_err().contains("Already"));

    let known = || get(home, &scene.project).unwrap();
    let news = handed(home, &known());
    let text = super::super::super::news::message(&news);
    assert!(text.contains(&format!(
        "- \"Split settings\" ({from}) hands over h1: Add dictation"
    )));
    assert!(text.contains("> I also want\n>\n> dictation") && !text.contains("split it"));
    assert!(text.contains("as `handoff`"));

    let pass = |to: &str| json!({"thread": to, "message": "Yours", "handoff": "h1"});
    let back = scene.call(&scene.chat, "message_thread", pass(&from)).await;
    assert!(back.unwrap_err().contains("came from"));
    scene
        .call(&scene.chat, "message_thread", pass(&owner))
        .await
        .unwrap();
    let (to, message) = scene.app.sent.lock().unwrap().pop().unwrap();
    assert_eq!(to, owner);
    assert!(message.starts_with(FROM_CHAT) && message.contains("> dictation"));
    assert!(message.contains("Handed over from \"Split settings\""));
    let handoff = known().handoffs.remove(0);
    assert_eq!(handoff.to.as_deref(), Some(owner.as_str()));
    assert!(handoff.words.is_empty() && handed(home, &known()).is_empty());
    let twice = scene
        .call(&scene.chat, "message_thread", pass(&owner))
        .await;
    assert!(twice.unwrap_err().contains("already"));
    let seen = scene
        .call(&from, "project_overview", json!({}))
        .await
        .unwrap();
    assert!(seen.contains(&format!("went to {owner}")), "{seen}");
}

#[tokio::test]
async fn a_handoff_starts_a_thread_and_a_failed_one_keeps_waiting() {
    let mut scene = Scene::new();
    let home = scene.home.path().to_owned();
    let folder = home.join("code/api");
    git_folder(&folder);
    let path = json!({"path": folder});
    scene
        .call(&scene.chat, "add_repository", path)
        .await
        .unwrap();
    let from = thread(&home, "Split settings", &scene.project, false);
    let owner = thread(&home, "Message field", &scene.project, false);
    hand(&scene, &from, "Add dictation", 1).await.unwrap();
    assert!(hand(&scene, &scene.chat, "Add more", 1).await.is_err());

    scene.app.offline = true;
    let pass = json!({"thread": owner, "message": "Yours", "handoff": "h1"});
    let failed = scene.call(&scene.chat, "message_thread", pass).await;
    assert!(failed.is_err());
    assert_eq!(get(&home, &scene.project).unwrap().handoffs[0].to, None);

    let start =
        json!({"repository": "api", "title": "Dictation", "brief": "Do it", "handoff": "h1"});
    scene
        .call(&scene.chat, "start_thread", start)
        .await
        .unwrap();
    let brief = scene.app.started.lock().unwrap().pop().unwrap().brief;
    assert!(brief.contains("Do it") && brief.contains("The user wrote nothing"));
    let known = get(&home, &scene.project).unwrap();
    assert_eq!(known.handoffs[0].to.as_deref(), Some("t-new"));
}

#[tokio::test]
async fn the_chat_hears_of_a_handoff_once_unless_its_turn_never_started() {
    use super::super::super::news;
    let scene = Scene::new();
    let home = scene.home.path();
    let from = thread(home, "Split settings", &scene.project, false);
    hand(&scene, &from, "Add dictation", 1).await.unwrap();
    let before = get(home, &scene.project).unwrap();
    let items = handed(home, &before);
    let mut after = before.clone();
    news::tell(&mut after, &items);
    assert!(handed(home, &after).is_empty() && news::unheard(&after, items.clone()).is_empty());
    assert!(after.told.is_empty() && after.own_turns == 1);
    news::untell(&mut after, &before, &items);
    assert_eq!(after, before);

    super::super::super::change(home, &scene.project, |project| {
        project.paused = true;
        Ok(())
    })
    .unwrap();
    let rests = hand(&scene, &from, "Add more", 1).await.unwrap();
    assert!(rests.contains("rests until"));
}
