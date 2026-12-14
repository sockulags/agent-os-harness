use super::*;

#[tokio::test]
async fn stored_choices_cannot_write_through_another_sessions_lease() {
    let (_home, deps, threads) = test_threads().await;
    let thread = deps.store().create("owned", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    let owner = threads.activate(&id).await.unwrap();
    let choice = ThreadChoice {
        model: Some("changed".into()),
        trust: Trust::Ask,
        ..Default::default()
    };
    assert!(session::change_stored_choice(&deps, &id, choice.clone()).is_err());
    assert_eq!(&deps.store().meta(&id).unwrap(), thread.meta());
    drop(owner);
    threads.retire_idle_session(&id).await.unwrap();
    session::change_stored_choice(&deps, &id, choice).unwrap();
    assert_eq!(deps.store().meta(&id).unwrap().trust, Trust::Ask);
}

async fn replace_with_pending_choice(switch_provider: bool) {
    let (_home, mut deps, threads) = test_threads().await;
    let mut thread = deps.store().create("pending", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    thread
        .set_choice(ThreadChoice {
            trust: Trust::Full,
            ..Default::default()
        })
        .unwrap();
    let controls = threads.activate(&id).await.unwrap();
    let running = controls.session.lock().await;
    controls
        .apply_picker(ThreadChoice {
            trust: Trust::Ask,
            model: Some("next".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(controls.hub.trust(), Trust::Full);
    assert_eq!(deps.store().meta(&id).unwrap().trust, Trust::Full);
    drop(running);

    threads.retire_idle_session(&id).await.unwrap();
    let replacement = if switch_provider {
        let mut other = deps.providers[0].clone();
        other.id = "other".into();
        deps.probe = Some(CapabilityMatrix {
            date: "today".into(),
            os: "test".into(),
            harness_version: "test".into(),
            providers: vec![ready(&other)],
        });
        deps.providers.push(other);
        ThreadSession::switch_main_agent(deps.clone(), &id, "other", None).unwrap()
    } else {
        ThreadSession::compact(deps.clone(), &id).unwrap()
    };
    assert_eq!(replacement.hub().trust(), Trust::Ask);
    let meta = deps.store().meta(&id).unwrap();
    assert_eq!(meta.trust, Trust::Ask);
    assert_eq!(meta.model.as_deref(), (!switch_provider).then_some("next"));
    replacement.close().await;
}

#[tokio::test]
async fn compaction_keeps_the_pending_trust_and_model() {
    replace_with_pending_choice(false).await;
}

#[tokio::test]
async fn switching_provider_keeps_the_pending_trust() {
    replace_with_pending_choice(true).await;
}

#[tokio::test]
async fn failed_retirement_preserves_the_session_and_pending_choice() {
    let (_home, deps, threads) = test_threads().await;
    let thread = deps.store().create("busy", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    let controls = threads
        .adopt(ThreadSession::open(deps.clone(), &id).unwrap())
        .await;
    let owner = ThreadSession::open_owned(deps.clone(), &id).unwrap();
    controls.choice.set(ThreadChoice {
        trust: Trust::Ask,
        ..Default::default()
    });
    assert!(threads.retire_idle_session(&id).await.is_err());
    let retained = threads.controls(&id).unwrap();
    assert!(Arc::ptr_eq(&retained, &controls));
    assert_eq!(retained.choice.peek().unwrap().trust, Trust::Ask);
    assert_eq!(&deps.store().meta(&id).unwrap(), thread.meta());
    owner.close().await;
    threads.retire_idle_session(&id).await.unwrap();
    assert_eq!(deps.store().meta(&id).unwrap().trust, Trust::Ask);
}

#[tokio::test]
async fn rejected_explore_keeps_the_earlier_pending_choice_for_the_next_turn() {
    use harness_contracts::ThreadMode;
    let (_home, mut deps, threads) = test_threads().await;
    let mut report = ready(&deps.providers[0]);
    report.gate_mode = Some("read-only".into());
    report.launch_id = Some("stale-launch".into());
    deps.probe = Some(CapabilityMatrix {
        date: "today".into(),
        os: "test".into(),
        harness_version: "test".into(),
        providers: vec![report],
    });
    let mut thread = deps.store().create("pending", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    thread
        .set_choice(ThreadChoice {
            trust: Trust::Full,
            ..Default::default()
        })
        .unwrap();
    let controls = threads
        .adopt(ThreadSession::open_owned(deps.clone(), &id).unwrap())
        .await;
    let pending = ThreadChoice {
        trust: Trust::Ask,
        model: Some("next".into()),
        ..Default::default()
    };
    let running = controls.session.lock().await;
    controls.apply_picker(pending.clone()).await.unwrap();
    drop(running);

    let error = controls
        .apply_picker(ThreadChoice {
            mode: Some(ThreadMode::Explore),
            ..pending.clone()
        })
        .await
        .unwrap_err();
    assert!(error.contains("Explore requires"), "{error}");
    assert_eq!(controls.choice.peek(), Some(pending));
    assert_eq!(controls.hub.trust(), Trust::Full);
    assert_eq!(deps.store().meta(&id).unwrap().mode, ThreadMode::Work);

    let mut slot = controls.session.lock().await;
    slot.as_mut().unwrap().apply_choice().await.unwrap();
    assert_eq!(controls.hub.trust(), Trust::Ask);
    let meta = deps.store().meta(&id).unwrap();
    assert_eq!(meta.trust, Trust::Ask);
    assert_eq!(meta.model.as_deref(), Some("next"));
    assert_eq!(meta.mode, ThreadMode::Work);
    assert!(controls.choice.peek().is_none());
}

#[tokio::test]
async fn successful_mode_switch_ignores_stale_picker_values() {
    use harness_contracts::ThreadMode;
    let (_home, mut deps, threads) = test_threads().await;
    let mut report = ready(&deps.providers[0]);
    report.gate_mode = Some("read-only".into());
    deps.probe = Some(CapabilityMatrix {
        date: "today".into(),
        os: "test".into(),
        harness_version: "test".into(),
        providers: vec![report],
    });
    let stale = |mode| ThreadChoice {
        model: Some("old".into()),
        thought_level: Some("low".into()),
        trust: Trust::Full,
        mode,
    };
    let mut thread = deps.store().create("mode", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    thread.set_choice(stale(None)).unwrap();
    let controls = threads
        .adopt(ThreadSession::open_owned(deps.clone(), &id).unwrap())
        .await;
    let running = controls.session.lock().await;
    controls
        .apply_picker(ThreadChoice {
            trust: Trust::Ask,
            model: Some("next".into()),
            thought_level: Some("high".into()),
            mode: None,
        })
        .await
        .unwrap();
    assert_eq!(controls.hub.trust(), Trust::Full);
    drop(running);

    let check = |mode| {
        let saved = deps.store().meta(&id).unwrap();
        assert_eq!(saved.mode, mode);
        assert_eq!(saved.trust, Trust::Ask);
        assert_eq!(saved.model.as_deref(), Some("next"));
        assert_eq!(saved.thought_level.as_deref(), Some("high"));
    };
    for mode in [ThreadMode::Explore, ThreadMode::Work] {
        controls.apply_picker(stale(Some(mode))).await.unwrap();
        check(mode);
        assert_eq!(controls.hub.trust(), Trust::Ask);
        assert!(controls.choice.peek().is_none());
    }
    threads.retire_idle_session(&id).await.unwrap();
    session::change_stored_choice(&deps, &id, stale(Some(ThreadMode::Explore))).unwrap();
    check(ThreadMode::Explore);
}
