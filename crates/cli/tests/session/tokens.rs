use super::*;
use harness_contracts::TokenCount;

fn lines(deps: &SessionDeps) -> Vec<serde_json::Value> {
    let Ok(folder) = std::fs::read_dir(deps.home.join("token-use")) else {
        return Vec::new();
    };
    let mut files: Vec<_> = folder.map(|file| file.unwrap().path()).collect();
    files.sort();
    files
        .iter()
        .flat_map(|file| {
            std::fs::read_to_string(file)
                .unwrap()
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect::<Vec<_>>()
        })
        .collect()
}

fn ended(deps: &SessionDeps, id: &str) -> usize {
    events(deps, id)
        .iter()
        .filter(|event| matches!(event, ThreadEvent::TurnEnded { .. }))
        .count()
}

#[tokio::test]
async fn every_finished_turn_leaves_one_line_also_after_a_restart() {
    let world = World::new();
    let known = |deps: &mut SessionDeps| {
        deps.legacy_workflow = false;
        deps.providers[0].env.insert(
            "FAKE_ACP_AGENT".into(),
            "@agentclientprotocol/codex-acp 2.14.1".into(),
        );
    };
    let mut deps = world.harness().await;
    known(&mut deps);
    let project = Some(world.project.clone());
    let (mut session, _) = ThreadSession::start(deps.clone(), "fake", project, "say one")
        .await
        .unwrap();
    session.send("say two").await.unwrap();
    let id = session.id();
    session.close().await;
    assert_eq!(lines(&deps).len(), 2);

    let mut deps = world.harness().await;
    known(&mut deps);
    let mut session = ThreadSession::open(deps.clone(), &id).unwrap();
    // Opening replays the thread, and the next message loads the earlier session.
    assert_eq!(lines(&deps).len(), 2);
    session.send("say three").await.unwrap();
    session.close().await;

    let rows = lines(&deps);
    assert_eq!(rows.len(), 3);
    assert_eq!(ended(&deps, &id), 3);
    for row in &rows {
        assert_eq!(row["provider"], "fake");
        assert_eq!(row["model"], "Standard");
        assert_eq!(row["role"], "main");
        assert_eq!(row["thread"], id);
        assert_eq!(
            (&row["inputTokens"], &row["outputTokens"]),
            (&10.into(), &2.into())
        );
    }
    let seen = harness_core::tokens::summary(&deps.home, 0, 0).unwrap();
    let expected = TokenCount {
        input: 30,
        output: 6,
        turns: 3,
        ..TokenCount::default()
    };
    assert_eq!(seen.providers[0].models[0].week, expected);
    assert_eq!(seen.threads[0].week, expected);
}

#[tokio::test]
async fn numbers_from_an_unknown_adapter_are_left_out_and_marked() {
    let world = World::new();
    let deps = world.harness().await;
    ThreadSession::start(deps.clone(), "fake", None, "say one")
        .await
        .unwrap();
    let rows = lines(&deps);
    assert_eq!(rows.len(), 1);
    assert!(rows[0]["inputTokens"].is_null());
    assert_eq!(rows[0]["unclear"], true);
}

#[tokio::test]
async fn a_blocked_token_ledger_does_not_stop_the_thread() {
    let world = World::new();
    let deps = world.harness().await;
    std::fs::create_dir_all(&deps.home).unwrap();
    std::fs::write(deps.home.join("token-use"), "").unwrap();
    let (session, outcome) = ThreadSession::start(deps.clone(), "fake", None, "say one")
        .await
        .unwrap();
    assert_eq!(outcome.stop_reason, "end_turn");
    assert_eq!(ended(&deps, &session.id()), 1);
}
