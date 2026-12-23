use super::*;

#[tokio::test]
async fn stored_visuals_survive_restart_without_forwarding_old_console_output() {
    let world = World::new();
    let deps = world.harness().await;
    let message = r#"Call the tool show_html of the MCP server named harness with arguments {"title":"Sales", "html":"<p>chart</p>", "height":300}"#;
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    let thread = session.id();
    session.close().await;
    let view = harness_core::session::stored_view(&deps, &thread).unwrap();
    let id = view
        .items
        .windows(2)
        .find_map(|pair| match pair {
            [
                harness_contracts::ThreadItem::Render {
                    id,
                    title,
                    height: 300,
                    ..
                },
                harness_contracts::ThreadItem::Agent { .. },
            ] if title == "Sales" => Some(id.clone()),
            _ => None,
        })
        .expect("the page is directly above the reply");
    let mut session = ThreadSession::open(deps, &thread).unwrap();
    session.hub().record(ThreadEvent::RenderLog {
        id,
        lines: vec!["Bearer fixture-private-value".into()],
    });
    session.send("check the chart").await.unwrap();
    session.send("next message").await.unwrap();
    let sent = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect::<String>();
    assert_eq!(sent.matches("Bearer fixture-private-value").count(), 0);
    session.close().await;
}

#[tokio::test]
async fn spec_75_show_media_puts_the_files_in_the_thread_on_their_own() {
    let world = World::new();
    let deps = world.harness().await;
    std::fs::write(world.project.join("shot.png"), b"png").unwrap();
    let message = r#"Call the tool show_media of the MCP server named harness with arguments {"paths": ["shot.png", "gone.png"]}"#;
    let (session, _) =
        ThreadSession::start(deps.clone(), "fake", Some(world.project.clone()), message)
            .await
            .unwrap();
    let entries = deps.store().open(&session.id()).unwrap().replay().unwrap();
    let result = entries
        .iter()
        .find_map(|entry| match &entry.event {
            ThreadEvent::ToolUse { tool, result, .. } if tool == "show_media" => {
                Some(result.clone())
            }
            _ => None,
        })
        .unwrap();
    assert!(
        result.contains("The user sees 1") && result.contains("gone.png"),
        "{result}"
    );
    let view = harness_core::session::stored_view(&deps, &session.id()).unwrap();
    // It stays in view under the turn's reply, not inside the folded steps.
    let reply = view.items.iter().rev().find_map(|item| match item {
        harness_contracts::ThreadItem::Agent { media, .. } => Some(media),
        _ => None,
    });
    let shown = reply.is_some_and(|media| {
        media.iter().any(|group| {
            group
                .files
                .iter()
                .any(|file| file.path.ends_with("shot.png"))
        })
    });
    assert!(shown, "{:?}", view.items);
    session.close().await;
}

#[tokio::test]
async fn spec_68_attachments_reach_the_agent_and_its_media_and_diffs_reach_the_view() {
    use harness_contracts::{MediaKind, ThreadItem};
    let world = World::new();
    let deps = world.harness().await;
    std::fs::write(world.project.join("shot.png"), b"png").unwrap();
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say hello",
    )
    .await
    .unwrap();
    let attached = harness_core::media::save(&deps.home, "mine.png", b"png", 1).unwrap();
    session
        .send_with(
            "say look\nimage\nwhich images\ndiff README.md\nsay see shot.png and README.md",
            vec![attached.clone()],
        )
        .await
        .unwrap();
    let events: Vec<ThreadEvent> = deps
        .store()
        .open(&session.id())
        .unwrap()
        .replay()
        .unwrap()
        .into_iter()
        .map(|entry| entry.event)
        .collect();
    assert!(events.iter().any(|event| matches!(
        event,
        ThreadEvent::UserMessage { attachments, .. } if attachments == std::slice::from_ref(&attached)
    )));
    assert!(
        events.iter().any(
            |event| matches!(event, ThreadEvent::AgentMessage { text } if text == "images: 1")
        )
    );

    let view = session.view().unwrap();
    let agent = |wanted: &str| {
        view.items
            .iter()
            .find_map(|item| match item {
                ThreadItem::Agent {
                    text, media, diffs, ..
                } if text == wanted => Some((media.clone(), diffs.clone())),
                _ => None,
            })
            .unwrap_or_else(|| panic!("{wanted} is in view: {:#?}", view.items))
    };
    let (media, diffs) = agent("see shot.png and README.md");
    // Spec 75: the image the agent sent earlier in the turn comes first under the reply.
    let names: Vec<String> = media
        .iter()
        .flat_map(|group| group.files.iter())
        .map(|file| {
            Path::new(&file.path)
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    assert_eq!(names, ["image.png", "shot.png", "README.md"]);
    assert_eq!(
        (diffs.len(), diffs[0].added, diffs[0].removed),
        (1, 2, 1),
        "{diffs:?}"
    );
    // The agent's own image is saved under ~/.harness/media and joins the message before it.
    let all_media: Vec<_> = view
        .items
        .iter()
        .flat_map(|item| match item {
            ThreadItem::Turn { items, .. } => items.clone(),
            other => vec![other.clone()],
        })
        .flat_map(|item| match item {
            ThreadItem::Agent { media, .. } => media,
            _ => Vec::new(),
        })
        .flat_map(|group| group.files)
        .collect();
    assert!(all_media.iter().any(|file| file.kind == MediaKind::Image
        && Path::new(&file.path).starts_with(deps.home.join("media"))));

    let stranger = harness_contracts::MediaFile {
        path: world.project.join("shot.png").display().to_string(),
        kind: MediaKind::Image,
        bytes: 3,
        shape: None,
    };
    assert!(session.send_with("say hi", vec![stranger]).await.is_err());
    session.close().await;
}

#[tokio::test]
async fn spec_69_the_words_on_their_way_reach_the_view_before_the_ledger() {
    let world = World::new();
    let mut deps = world.harness().await;
    let (sent, mut heard) = tokio::sync::mpsc::unbounded_channel::<LiveText>();
    deps.live = Some(Arc::new(move |_: &str, words: &LiveText| {
        let _ = sent.send(words.clone());
    }));
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    while heard.try_recv().is_ok() {}
    let id = session.id();
    let words = session.live_slot();
    let canceller = session.canceller();
    let watch = async {
        let first = heard.recv().await.unwrap();
        let shared = session::live_words(&words);
        // The ledger does not hold the words yet, but it knows a turn is under way.
        let stored = session::stored_view(&deps, &id).unwrap();
        canceller.cancel();
        (first, shared, stored)
    };
    let (outcome, (first, shared, stored)) = tokio::join!(session.send("wait"), watch);
    outcome.unwrap();
    let waiting = LiveText {
        thought: false,
        text: "waiting".into(),
    };
    assert_eq!(first, waiting);
    assert_eq!(shared, Some(waiting));
    assert!(stored.turn_started_at.is_some());
    assert!(
        !stored
            .items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "waiting"))
    );

    let view = session.view().unwrap();
    assert_eq!(view.live, None);
    assert_eq!(view.turn_started_at, None);
    assert!(
        view.items
            .iter()
            .any(|item| matches!(item, ThreadItem::Agent { text, .. } if text == "waiting"))
    );
    session.close().await;
}
