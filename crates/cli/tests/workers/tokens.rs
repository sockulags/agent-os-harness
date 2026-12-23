use super::*;

#[tokio::test]
async fn a_worker_leaves_a_line_for_each_prompt_answered_under_its_role_and_thread() {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            settings.roles.reader = Some(RoleSetting {
                provider: Some("other".into()),
                model: Some("strong".into()),
            });
        })
        .await;
    for provider in &mut deps.providers {
        provider.env.insert(
            "FAKE_ACP_AGENT".into(),
            "@agentclientprotocol/claude-agent-acp 0.119.1".into(),
        );
    }
    let project = Some(world.project.clone());
    let (session, _) = ThreadSession::start(deps.clone(), "fake", project, "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let reader = workers.delegate("reader", "wait").unwrap().id;
    workers
        .wait_until(
            std::slice::from_ref(&reader),
            Duration::from_secs(30),
            |rows| rows[0].as_ref().unwrap().ran_on.is_some(),
        )
        .await;
    // The user's words end the first prompt and start a second one.
    workers.message(&reader, "say done").unwrap();
    let rows = workers.wait(std::slice::from_ref(&reader)).await;
    let row = rows[0].as_ref().unwrap();
    assert_eq!(row.state, WorkerState::Done);

    let folder = deps.home.join("token-use");
    let lines: Vec<Value> = std::fs::read_dir(folder)
        .unwrap()
        .flat_map(|file| {
            std::fs::read_to_string(file.unwrap().path())
                .unwrap()
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect::<Vec<_>>()
        })
        .collect();
    let of = |role: &str| -> Vec<&Value> { lines.iter().filter(|l| l["role"] == role).collect() };
    assert_eq!(of("main").len(), 1);
    let reader = of("reader");
    assert_eq!(reader.len(), 2);
    for line in &reader {
        assert_eq!(line["provider"], "other");
        assert_eq!(line["model"], "Strong");
        assert_eq!(line["thread"], session.id());
    }
    // The lines add up to what the thread shows for the worker.
    let sum: u64 = reader
        .iter()
        .filter_map(|l| l["inputTokens"].as_u64())
        .sum();
    assert_eq!(sum, row.input_tokens);
    assert!(sum > 0);
    session.close().await;
}
