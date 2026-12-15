use super::*;

#[tokio::test]
async fn unavailable_explicit_main_model_is_not_silently_substituted() {
    let world = World::new();
    let result = ThreadSession::start_with(
        world.harness().await,
        "fake",
        Some(world.project.clone()),
        "which model",
        ThreadChoice {
            model: Some("missing".into()),
            ..ThreadChoice::default()
        },
    )
    .await;
    assert!(
        matches!(result,Err(SessionError::NotPickable{reason,..}) if reason.contains("No prompt sent"))
    );
}
