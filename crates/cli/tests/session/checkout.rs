use super::*;
use harness_core::{run_gate::tree_stamp, worktree::thread_directory};

async fn new_copy() -> (World, SessionDeps, PathBuf, ThreadSession) {
    let world = World::new();
    let deps = world.harness().await;
    let path = thread_directory(&world.project, &[&world.project], &deps.home, true).unwrap();
    let mut session = ThreadSession::after_checkout(
        deps.clone(),
        "fake",
        Some(&world.project),
        Some(path.clone()),
        "Inspect",
        ThreadChoice::default(),
    )
    .unwrap();
    session.own_thread().unwrap();
    assert!(!session.agent_running());
    (world, deps, path, session)
}

#[tokio::test]
async fn isolated_thread_snapshots_edits_after_adoption_before_the_first_prompt() {
    let (_world, _deps, path, mut session) = new_copy().await;
    let baseline = session.hub().state().opened_stamp;
    assert_eq!(baseline, tree_stamp(&path));
    std::fs::write(path.join("README.md"), "edited after adoption").unwrap();
    std::fs::write(path.join("untracked.txt"), "also edited").unwrap();
    let actual = tree_stamp(&path);
    assert_ne!(baseline, actual);
    session.send("say Read only").await.unwrap();
    assert_eq!(session.hub().state().opened_stamp, actual);
    session.close().await;
}

#[tokio::test]
async fn unreadable_isolated_checkout_stops_before_provider_access() {
    let (world, deps, path, mut session) = new_copy().await;
    std::fs::rename(path.join(".git"), path.join("saved-link")).unwrap();
    let error = session.send("say Never").await.unwrap_err();
    assert!(
        error
            .to_string()
            .contains("Cannot verify the isolated checkout"),
        "{error}"
    );
    assert!(!session.agent_running());
    assert!(
        deps.store()
            .meta(&session.id())
            .unwrap()
            .session_id
            .is_none()
    );
    assert!(
        std::fs::read_dir(&world.agent_state)
            .unwrap()
            .next()
            .is_none()
    );
    let entries = deps.store().entries(&session.id()).unwrap();
    assert!(matches!(
        entries.last().map(|e| &e.event),
        Some(ThreadEvent::Error { .. })
    ));
    assert_eq!(
        entries
            .iter()
            .filter(
                |e| matches!(&e.event, ThreadEvent::UserMessage { text, .. } if text == "say Never")
            )
            .count(),
        1
    );
    std::fs::rename(path.join("saved-link"), path.join(".git")).unwrap();
    std::fs::write(path.join("README.md"), "edited during recovery").unwrap();
    let actual = tree_stamp(&path);
    session.send("say Never").await.unwrap();
    assert_eq!(session.hub().state().opened_stamp, actual);
    let sent = std::fs::read_dir(&world.agent_state)
        .unwrap()
        .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
        .collect::<String>();
    assert_eq!(sent.matches("say Never").count(), 1);
    assert!(sent.contains("Harness runs the agent-os beta's gate itself"));
    session.close().await;
}

#[tokio::test]
async fn origin_policy_changed_after_isolation_still_blocks_provider_startup() {
    let (world, _deps, _path, mut session) = new_copy().await;
    std::fs::create_dir_all(world.project.join(".harness")).unwrap();
    std::fs::write(
        world.project.join(".harness/settings.json"),
        r#"{"roles":{"allowedProviders":["other"]}}"#,
    )
    .unwrap();
    assert!(matches!(
        session.send("say Never").await,
        Err(SessionError::Settings(_))
    ));
    assert!(!session.agent_running());
    assert!(
        std::fs::read_dir(&world.agent_state)
            .unwrap()
            .next()
            .is_none()
    );
    session.close().await;
}

#[tokio::test]
async fn reopened_isolated_checkout_takes_a_fresh_snapshot_before_access() {
    let (_world, deps, path, session) = new_copy().await;
    let id = session.id();
    session.close().await;
    std::fs::rename(path.join(".git"), path.join("saved-link")).unwrap();
    let mut session = ThreadSession::open(deps, &id).unwrap();
    assert!(matches!(
        session.send("say Reopened").await,
        Err(SessionError::Checkout(_))
    ));
    assert!(!session.agent_running());
    std::fs::rename(path.join("saved-link"), path.join(".git")).unwrap();
    std::fs::write(path.join("README.md"), "edited after reopen").unwrap();
    let actual = tree_stamp(&path);
    session.send("say Reopened").await.unwrap();
    assert_eq!(session.hub().state().opened_stamp, actual);
    session.close().await;
}
