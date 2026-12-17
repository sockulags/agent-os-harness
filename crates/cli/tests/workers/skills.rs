use super::*;

#[tokio::test]
async fn standalone_delegation_reads_a_skill_without_a_beta_or_evidence_folder() {
    let world = World::new();
    let mut deps = world.harness(|_| {}).await;
    deps.legacy_workflow = false;
    deps.settings.agent_os = Default::default();
    let brief = call("read_skill", json!({"id":"global:present"}));
    let script = [
        call("delegate", json!({"role":"reader","brief":brief})),
        call("wait_workers", json!({"ids":["w1"]})),
    ]
    .join("\n");
    let (session, outcome) =
        ThreadSession::start(deps, "fake", Some(world.project.clone()), &script)
            .await
            .unwrap();
    let entries = world.entries(&session);
    assert!(
        agent_text(&entries, Some("w1"))
            .join("")
            .contains("--chart-1"),
        "{:?}",
        agent_text(&entries, None)
    );
    assert_eq!(outcome.missing, None);
    assert!(!world.project.join(".agent-os/evidence").exists());
    session.close().await;
}
