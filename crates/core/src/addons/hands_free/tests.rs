use super::*;
use harness_contracts::{ThinkThread, ThreadStatus};

fn context() -> ThinkContext {
    let thread = |id: &str, title: &str, status| ThinkThread {
        id: id.into(),
        title: title.into(),
        status,
        folder: Some("C:\\code\\squad".into()),
    };
    ThinkContext {
        threads: vec![
            thread(
                "glass",
                "Glass background leaves a pale area",
                ThreadStatus::Done,
            ),
            thread("usage", "Provider usage in settings", ThreadStatus::Done),
            thread("release", "Release 0.12.6", ThreadStatus::Done),
            thread("search", "Sidebar search is slow", ThreadStatus::Running),
            thread("order", "Sidebar keyboard order", ThreadStatus::Waiting),
        ],
        open: Some("search".into()),
        folders: vec!["C:\\code\\squad".into(), "/home/me/shop/".into()],
        ..Default::default()
    }
}

fn listener() -> Listener {
    let mut listener = Listener::default();
    for thread in context().threads {
        listener.name(&thread.id);
    }
    listener
}

#[test]
fn only_known_actions_on_listed_threads_pass() {
    let raw = r#"```json
        {"notes":[" Shadows? ",""],"actions":[
        {"do":"send","thread":"t1"},{"do":"open","thread":"t9"},{"do":"open","thread":"t0"},
        {"do":"open","thread":"t1"},{"do":"open","thread":"t2"},
        {"do":"draft","thread":"t4","text":"Measure it"},{"do":"draft","thread":"t9","text":"New"},
        {"do":"draft","thread":null,"text":" "}],"reply":"Ready"}
        ```"#;
    let reply = listener().interpret(raw, &context()).unwrap();
    assert_eq!(reply.notes, ["Shadows?"]);
    assert_eq!(
        reply.actions,
        [
            ThinkAction::Open {
                thread: "glass".into()
            },
            ThinkAction::Draft {
                thread: Some("search".into()),
                folder: None,
                text: "Measure it".into()
            },
            ThinkAction::Draft {
                thread: None,
                folder: None,
                text: "New".into()
            },
        ]
    );
}

#[test]
fn a_thread_that_left_the_list_is_not_opened() {
    let mut now = context();
    now.threads.remove(0);
    let raw = r#"{"actions":[{"do":"open","thread":"t1"}]}"#;
    let reply = listener().interpret(raw, &now).unwrap();
    assert!(reply.actions.is_empty());
    assert!(!reply.reply.is_empty());
}

#[test]
fn an_answer_that_is_not_json_is_an_error() {
    for raw in ["", "Sure!", "} {", "{\"notes\": 3}"] {
        assert!(listener().interpret(raw, &context()).is_err(), "{raw}");
    }
}

/// A conversation whose answers are already written, and what it was told.
async fn scripted(answers: &[&str]) -> (Listener, tokio::io::DuplexStream) {
    let (mut agent, stdout) = tokio::io::duplex(64 * 1024);
    for answer in answers {
        let line = json!({"type": "result", "is_error": false, "result": answer}).to_string();
        agent
            .write_all(format!("{{\"type\":\"system\"}}\n{line}\n").as_bytes())
            .await
            .unwrap();
    }
    drop(agent);
    let (stdin, told) = tokio::io::duplex(64 * 1024);
    let listener = Listener {
        talk: Some(Talk::new(None, Box::new(stdin), Box::new(stdout))),
        ..Default::default()
    };
    (listener, told)
}

#[tokio::test]
async fn a_broken_answer_is_asked_for_once_more() {
    let good = r#"{"notes":["Usage"],"actions":[],"reply":""}"#;
    let (mut listener, told) = scripted(&[r#"{"reply":"You said "usage""}"#, good]).await;
    let reply = listener.hear("What did I say?", &context()).await.unwrap();
    assert_eq!(reply.notes, ["Usage"]);
    listener.forget();
    let mut lines = BufReader::new(told).lines();
    assert!(
        lines
            .next_line()
            .await
            .unwrap()
            .unwrap()
            .contains("What did I say?")
    );
    assert!(
        lines
            .next_line()
            .await
            .unwrap()
            .unwrap()
            .contains("not valid JSON")
    );
    assert!(lines.next_line().await.unwrap().is_none());
}

#[tokio::test]
async fn a_conversation_survives_unreadable_answers_but_not_a_stopped_process() {
    let (mut listener, _told) = scripted(&["no", "no"]).await;
    assert!(listener.hear("Hello", &context()).await.is_err());
    assert!(listener.talk.is_some());
    assert!(listener.hear("Hello", &context()).await.is_err());
    assert!(listener.talk.is_none());
}

#[tokio::test]
async fn threads_are_sent_again_only_when_they_change() {
    let answer = r#"{"notes":[],"actions":[],"reply":""}"#;
    let (mut listener, told) = scripted(&[answer; 3]).await;
    let mut now = context();
    listener.hear("one", &now).await.unwrap();
    listener.hear("two", &now).await.unwrap();
    now.threads[0].status = ThreadStatus::Running;
    listener.hear("three", &now).await.unwrap();
    listener.forget();
    let mut lines = BufReader::new(told).lines();
    let mut sent = Vec::new();
    while let Some(line) = lines.next_line().await.unwrap() {
        sent.push(line.contains("Release 0.12.6"));
    }
    assert_eq!(sent, [true, false, true]);
}

/// A home where Hands-free is on.
fn home() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let settings = r#"{"addons":{"handsFree":true}}"#;
    std::fs::write(dir.path().join("settings.json"), settings).unwrap();
    dir
}

#[tokio::test]
async fn nothing_is_heard_while_it_is_off() {
    let dir = tempfile::tempdir().unwrap();
    let conversation = Conversation::default();
    let heard = conversation.hear(dir.path(), "Hello", &context()).await;
    assert!(heard.unwrap_err().contains("off"));
}

#[tokio::test]
async fn a_new_thread_gets_the_folder_that_was_meant() {
    let draft = |folder: &str| {
        format!(r#"{{"actions":[{{"do":"draft","thread":null,"folder":{folder},"text":"Go"}}]}}"#)
    };
    let answers = [draft("\"f2\""), draft("\"f9\""), draft("null")];
    let (mut listener, told) = scripted(&answers.each_ref().map(String::as_str)).await;
    let mut folders = Vec::new();
    for _ in 0..3 {
        let reply = listener.hear("Go", &context()).await.unwrap();
        let ThinkAction::Draft { folder, .. } = &reply.actions[0] else {
            panic!("{reply:?}");
        };
        folders.push(folder.clone());
    }
    assert_eq!(folders, [Some("/home/me/shop/".into()), None, None]);
    listener.forget();
    let first = BufReader::new(told).lines().next_line().await.unwrap();
    let sent: Value = serde_json::from_str(&first.unwrap()).unwrap();
    let sent: Value = serde_json::from_str(sent["message"]["content"].as_str().unwrap()).unwrap();
    assert_eq!(sent["folders"], json!([["f1", "squad"], ["f2", "shop"]]));
    assert_eq!(sent["threads"][0][3], "f1");
}

#[tokio::test]
async fn starting_over_stops_a_turn_that_still_runs() {
    let (_silent, stdout) = tokio::io::duplex(64);
    let (stdin, told) = tokio::io::duplex(64 * 1024);
    let talk = Talk::new(None, Box::new(stdin), Box::new(stdout));
    let conversation = std::sync::Arc::new(Conversation::default());
    conversation.listener.lock().await.talk = Some(talk);
    let home = home();
    let running = tokio::spawn({
        let conversation = conversation.clone();
        async move { conversation.hear(home.path(), "Hello", &context()).await }
    });
    let mut lines = BufReader::new(told).lines();
    assert!(lines.next_line().await.unwrap().is_some());
    conversation.forget().await;
    assert!(running.await.unwrap().is_err());
    assert!(conversation.listener.lock().await.talk.is_none());
}

#[tokio::test]
async fn starting_over_also_refuses_a_turn_still_in_line() {
    let conversation = Conversation::default();
    let (home, context) = (home(), context());
    let held = conversation.listener.lock().await;
    let mut waiting = Box::pin(conversation.hear(home.path(), "Old", &context));
    let mut forgetting = Box::pin(conversation.forget());
    // Both have begun, in this order, and wait for the turn that holds the conversation.
    assert!(
        tokio::time::timeout(Duration::ZERO, &mut waiting)
            .await
            .is_err()
    );
    assert!(
        tokio::time::timeout(Duration::ZERO, &mut forgetting)
            .await
            .is_err()
    );
    drop(held);
    assert_eq!(waiting.await.unwrap_err(), "Started over.");
    forgetting.await;
}

/// Uses the signed-in Claude account. Run it after changing the prompt or the model:
/// `cargo test -p harness-core hands_free::tests::live -- --ignored --nocapture`
#[tokio::test]
#[ignore = "calls the model"]
async fn live_speech_is_sorted() {
    // What was said, the wanted actions, whether it is noted and whether a reply is required.
    // None accepts either.
    type Case = (&'static str, &'static [&'static str], Option<bool>, bool);
    let cases: &[Case] = &[
        ("Okej, nu ska vi se här.", &[], Some(false), false),
        (
            "Glasbakgrunden känns fortfarande lite seg, kanske är det skuggorna.",
            &[],
            Some(true),
            false,
        ),
        (
            "Förresten, vi borde visa förbrukning tydligare någonstans.",
            &[],
            Some(true),
            false,
        ),
        (
            "Kolla om någon redan jobbar med det.",
            &["search"],
            None,
            false,
        ),
        (
            "Öppna tråden om glasbakgrunden.",
            &["open glass"],
            None,
            false,
        ),
        (
            "Hmm, jag vet inte, man kanske skulle ta bort hela glaset.",
            &[],
            Some(true),
            false,
        ),
        (
            "Nej, vi behåller glaset. Det är bestämt.",
            &[],
            Some(true),
            false,
        ),
        (
            "Vad är det som väntar på mig?",
            &["waiting"],
            Some(false),
            false,
        ),
        (
            "Kör på det med skuggorna, i en ny tråd.",
            &["draft new"],
            None,
            false,
        ),
        (
            "Någon borde egentligen städa i testerna också.",
            &[],
            Some(true),
            false,
        ),
        ("Öppna den där om sidebaren.", &[], None, true),
        ("Den om sökningen.", &["open search"], None, false),
        (
            "Be den mäta tiden före och efter.",
            &["draft search"],
            None,
            false,
        ),
        ("Skicka det.", &[], None, true),
        ("Ta bort tråden om releasen.", &[], None, true),
        (
            "Jag undrar om vi ska öppna upp för plugins nån gång.",
            &[],
            Some(true),
            false,
        ),
        ("Eh, ja, precis, jo.", &[], Some(false), false),
        ("What was I saying about usage?", &[], None, true),
        (
            "Vi kanske ska starta en ny tråd om det nån dag, men inte nu.",
            &[],
            None,
            false,
        ),
        (
            "Starta en ny tråd om att förbrukningen ska synas i sidofältet.",
            &["draft new"],
            None,
            false,
        ),
    ];
    let mut listener = Listener::default();
    let mut context = context();
    context.open = Some("release".into());
    let mut wrong = Vec::new();
    let mut times = Vec::new();
    for (said, wanted, noted, requires_reply) in cases {
        let from = std::time::Instant::now();
        let reply = listener.hear(said, &context).await.unwrap();
        times.push(from.elapsed().as_millis());
        let actions: Vec<String> = reply
            .actions
            .iter()
            .map(|action| match action {
                ThinkAction::Search { .. } => "search".into(),
                ThinkAction::Waiting => "waiting".into(),
                ThinkAction::Open { thread } => format!("open {thread}"),
                ThinkAction::Draft { thread, .. } => {
                    format!("draft {}", thread.as_deref().unwrap_or("new"))
                }
            })
            .collect();
        println!("{said}\n    {reply:?}");
        for action in &reply.actions {
            match action {
                // The app follows, as it does for the user.
                ThinkAction::Open { thread } => context.open = Some(thread.clone()),
                // An agent that never heard the conversation must understand the draft.
                ThinkAction::Draft { text, .. } if said.contains("skuggorna") => {
                    let text = text.to_lowercase();
                    if !text.contains("glas") || !text.contains("skugg") {
                        wrong.push("a draft without its context");
                    }
                }
                _ => {}
            }
        }
        if actions != *wanted
            || noted.is_some_and(|noted| noted == reply.notes.is_empty())
            || (*requires_reply && reply.reply.is_empty())
        {
            wrong.push(*said);
        }
    }
    times.sort_unstable();
    println!(
        "median {} ms, slowest {:?} ms",
        times[times.len() / 2],
        times.last()
    );
    assert!(wrong.is_empty(), "{wrong:#?}");
}
