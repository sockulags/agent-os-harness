use super::*;

#[tokio::test]
async fn extra_mcp_servers_reach_the_main_agent_and_the_roles_they_name() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.mcp_servers = vec![
                ExtraMcpServer {
                    name: "basis".into(),
                    command: Some("basis-mcp".into()),
                    args: vec!["--stdio".into()],
                    env: Default::default(),
                    url: None,
                    headers: Default::default(),
                    to: vec![McpTarget::Main, McpTarget::Reader],
                },
                ExtraMcpServer {
                    name: "docs".into(),
                    command: None,
                    args: Vec::new(),
                    env: Default::default(),
                    url: Some("http://127.0.0.1:9/mcp".into()),
                    headers: Default::default(),
                    to: vec![McpTarget::Reader],
                },
            ];
        })
        .await;
    let script = [
        "which servers".to_owned(),
        call(
            "delegate",
            json!({"role": "reader", "brief": "which servers"}),
        ),
        call(
            "delegate",
            json!({"role": "judge", "brief": "which servers"}),
        ),
        call("wait_workers", json!({"ids": ["w1", "w2"]})),
    ]
    .join("\n");
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();

    let entries = world.entries(&session);
    let main = agent_text(&entries, None).join("\n");
    assert!(
        main.starts_with("servers: harness (http), basis (stdio)"),
        "{main}"
    );
    assert_eq!(
        agent_text(&entries, Some("w1")),
        ["servers: harness (http), basis (stdio), docs (http)"]
    );
    assert_eq!(
        agent_text(&entries, Some("w2")),
        ["servers: harness (http)"]
    );
    session.close().await;
}

#[tokio::test]
async fn an_extra_mcp_server_needs_a_command_or_a_url() {
    let world = World::new();
    let deps = world
        .harness(|settings| {
            settings.mcp_servers = vec![ExtraMcpServer {
                name: "broken".into(),
                command: None,
                args: Vec::new(),
                env: Default::default(),
                url: None,
                headers: Default::default(),
                to: vec![McpTarget::Reader],
            }];
        })
        .await;
    let script = call("delegate", json!({"role": "reader", "brief": "say hi"}));
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
        .await
        .unwrap();
    let main = agent_text(&world.entries(&session), None).join("\n");
    assert!(
        main.contains("`broken` needs either a command or a url"),
        "{main}"
    );
    session.close().await;
}
