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
