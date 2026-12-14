use super::*;

async fn rejected_worker(
    mode: &str,
    approval: Option<&str>,
    local: Value,
) -> harness_contracts::WorkerStatus {
    let world = World::new();
    let mut deps = world
        .harness(|settings| {
            if mode == "invalid" {
                settings.roles.reader = Some(RoleSetting {
                    provider: None,
                    model: Some("gone".into()),
                });
            }
            if let Some(provider) = approval {
                settings.roles.reserve_models = Some(
                    [(
                        "reader".into(),
                        RoleSetting {
                            provider: Some(provider.into()),
                            model: Some("strong".into()),
                        },
                    )]
                    .into_iter()
                    .collect(),
                );
            }
        })
        .await;
    let folder = world.project.join(".harness");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("settings.json"), local.to_string()).unwrap();
    deps.providers[0]
        .env
        .insert("FAKE_ACP_QUOTA".into(), mode.into());
    let (session, _) = ThreadSession::start(deps, "fake", Some(world.project.clone()), "say ready")
        .await
        .unwrap();
    let workers = session.workers();
    let reader = workers.delegate("reader", "which model").unwrap();
    workers.wait(&[reader.id]).await.pop().unwrap().unwrap()
}

#[tokio::test]
async fn reserve_after_quota_requires_global_approval_and_a_clean_rejection() {
    let ok = rejected_worker("reject", Some("fake"), json!({})).await;
    assert_eq!(ok.state, WorkerState::Done, "{ok:?}");
    assert_eq!(ok.ran_on.as_deref(), Some("strong"));
    assert!(ok.report.unwrap().contains("model: strong"));
    for (mode, approval, local) in [
        ("partial", Some("fake"), json!({})),
        ("invalid", Some("fake"), json!({})),
        ("reject", Some("other"), json!({})),
        (
            "reject",
            None,
            json!({"roles":{"reserveModels":{"reader":{"provider":"fake","model":"strong"}}}}),
        ),
        (
            "reject",
            Some("fake"),
            json!({"roles":{"reader":{"model":"standard"}}}),
        ),
        (
            "reject",
            Some("fake"),
            json!({"pickers":{"fake":{"models":["standard"]}}}),
        ),
    ] {
        let row = rejected_worker(mode, approval, local).await;
        assert_eq!(row.state, WorkerState::Failed, "{row:?}");
        assert_ne!(row.ran_on.as_deref(), Some("strong"));
    }
}

#[tokio::test]
async fn unavailable_quota_pauses_before_the_main_prompt() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (mut session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    session.workers().set_quota_reserve(20);
    assert!(
        session
            .send_batch(&["say should never run".into()], vec![])
            .await
            .is_err()
    );
    let saved = deps.store().run_state(&session.id()).unwrap().unwrap();
    assert_eq!(saved.user_paused, Some(true));
    assert_eq!(saved.quota_reserve, Some(20));
    let entries = deps.store().entries(&session.id()).unwrap();
    assert!(
        !agent_text(&entries, None)
            .iter()
            .any(|text| text.contains("should never run"))
    );
}

#[tokio::test]
async fn a_worker_without_quota_data_holds_the_assignment() {
    let world = World::new();
    let deps = world.harness(|_| {}).await;
    let (session, _) = ThreadSession::start(
        deps.clone(),
        "fake",
        Some(world.project.clone()),
        "say ready",
    )
    .await
    .unwrap();
    let workers = session.workers();
    workers.set_quota_reserve(30);
    let worker = workers.delegate("reader", "which model").unwrap();
    let status = workers.wait(&[worker.id]).await.pop().unwrap().unwrap();
    assert_eq!(status.state, WorkerState::Failed);
    assert!(session.hub().on_hold());
    let saved = deps.store().run_state(&session.id()).unwrap().unwrap();
    assert_eq!(saved.quota_reserve, Some(30));
}
