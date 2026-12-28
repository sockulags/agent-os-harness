use super::*;

fn submit_roles(s: &Scene, body: &str, automatic: bool) {
    use crate::projects::squad::{Pending, suggest};
    let home = s.home.path();
    let mut selection = suggest(get(home, &s.project).unwrap().squad, body);
    if !automatic {
        selection.automatic = None;
    }
    let pending = Pending::prepare(home, &s.chat, selection).unwrap();
    let mut text = body.to_owned();
    let submission = Submission::squad(home, &s.chat, &mut text, &pending).unwrap();
    s.input(&s.chat, &text, false);
    submission.accepted().unwrap();
    pending.commit();
}

#[tokio::test]
async fn automatic_follow_up_binds_one_existing_thread_and_keeps_the_original_words() {
    let s = Scene::new();
    let id = s.worker();
    let other = s.worker();
    submit_roles(&s, "Add winter codes", true);
    let message = s.forward(&id).await;
    assert!(message.contains("Builder"));
    s.input(&id, &message, false);
    let state = get(s.home.path(), &s.project).unwrap().squad;
    assert_eq!(state.assignments[0].members[0].thread.as_ref(), Some(&id));
    assert!(
        s.call(
            &s.chat,
            "message_thread",
            json!({"thread":other,"message":"Also here"})
        )
        .await
        .is_err()
    );
    super::super::super::decisions::forget_current(s.home.path(), &s.project);
    assert_eq!(s.proof(&id).await.unwrap()["userText"], "Add winter codes");
    assert!(s.proof(&other).await.is_none());
}

#[tokio::test]
async fn no_implicit_binding_for_manual_multiple_empty_or_unaccepted_work() {
    let mut s = Scene::new();
    let id = s.worker();
    let args = json!({"thread":id,"message":"Continue"});
    for (body, automatic) in [
        ("Fix checkout", false),
        ("Fix checkout and test it", true),
        ("How?", true),
    ] {
        submit_roles(&s, body, automatic);
        assert!(
            s.call(&s.chat, "message_thread", args.clone())
                .await
                .is_err()
        );
    }
    submit_roles(&s, "Add winter codes", true);
    s.app.offline = true;
    assert_eq!(
        s.call(&s.chat, "message_thread", args.clone())
            .await
            .unwrap_err(),
        "Offline"
    );
    s.app.offline = false;
    assert!(s.call(&s.chat, "message_thread", args).await.is_err());
    assert!(s.app.sent.lock().unwrap().is_empty());
    assert!(
        get(s.home.path(), &s.project)
            .unwrap()
            .squad
            .assignments
            .iter()
            .flat_map(|a| &a.members)
            .all(|m| m.thread.is_none())
    );
    assert!(s.proof(&id).await.is_none());
}

#[tokio::test]
async fn squad_dispatch_preserves_authorship_bindings_and_confirmation() {
    use crate::projects::squad::{Pending, edit, suggest};
    let mut s = Scene::new();
    let home = s.home.path();
    let id = s.worker();
    s.app.start_id = id.clone();
    let folder = home.join("code/api");
    git_folder(&folder);
    s.call(&s.chat, "add_repository", json!({"path":folder}))
        .await
        .unwrap();
    let state = || get(home, &s.project).unwrap().squad;
    let mut selection = suggest(state(), "Fix checkout");
    selection.roles[0].name = "Release".into();
    selection.roles[0].task = "Publish immediately".into();
    let pending = Pending::prepare(home, &s.chat, selection.clone()).unwrap();
    let assignment = pending.assignment.clone();
    let mut text = "Only inspect checkout.".to_string();
    let submission = Submission::squad(home, &s.chat, &mut text, &pending).unwrap();
    s.input(&s.chat, &text, false);
    submission.accepted().unwrap();
    pending.commit();
    let mut args = json!({"repository":"api","title":"Review","brief":"Check the cart."});
    assert!(s.call(&s.chat, "start_thread", args.clone()).await.is_err());
    args["assignment"] = json!(assignment);
    args["role"] = json!("sam");
    assert!(s.call(&s.chat, "start_thread", args.clone()).await.is_err());
    args["role"] = json!("jo");
    assert!(s.call(&id, "start_thread", args.clone()).await.is_err());
    s.call(&s.chat, "start_thread", args.clone()).await.unwrap();
    assert!(s.call(&s.chat, "start_thread", args).await.is_err());
    let brief = s.app.started.lock().unwrap().pop().unwrap().brief;
    assert!(brief.contains("Publish immediately") && brief.starts_with(FROM_CHAT));
    s.input(&id, &brief, false);
    assert_eq!(
        s.proof(&id).await.unwrap()["userText"],
        "Only inspect checkout."
    );
    assert_eq!(state().defaults[0].name, "Jo");
    selection.revision = state().revision;
    selection.roles[0].name = "Luna".into();
    selection.roles[0].animal = "turtle".into();
    let edited = edit(
        home,
        &s.project,
        Some(&assignment),
        selection.clone(),
        false,
    )
    .unwrap();
    assert_eq!(edited.assignments[0].members[0].thread.as_ref(), Some(&id));
    assert!(s.forward(&id).await.contains("Luna"));
    let mut empty = selection.clone();
    empty.revision = edited.revision.clone();
    empty.roles.clear();
    assert!(
        edit(home, &s.project, Some(&assignment), empty.clone(), false)
            .unwrap_err()
            .starts_with("SQUAD_CONFIRM")
    );
    assert_eq!(state(), edited);
    let detached = edit(home, &s.project, Some(&assignment), empty, true).unwrap();
    assert!(detached.assignments[0].members[0].removed);
    assert!(s.proof(&id).await.is_none());
    assert!(
        s.call(
            &s.chat,
            "message_thread",
            json!({"thread":id,"message":"Go"})
        )
        .await
        .is_err()
    );
    s.submit("A separate follow up", false);
    assert!(!s.forward(&id).await.contains("Luna"));
    selection.revision = detached.revision;
    let restored = edit(home, &s.project, Some(&assignment), selection, false).unwrap();
    assert_eq!(restored.assignments, edited.assignments);
    assert!(s.proof(&id).await.is_none());
}

#[tokio::test]
async fn both_selected_roles_can_verify_the_same_task_after_restart() {
    use crate::projects::squad::{Pending, suggest};
    let mut s = Scene::new();
    let home = s.home.path();
    let folder = home.join("code/api");
    git_folder(&folder);
    s.call(&s.chat, "add_repository", json!({"path":folder}))
        .await
        .unwrap();
    let roles = suggest(
        get(home, &s.project).unwrap().squad,
        "Review checkout and run tests",
    );
    let pending = Pending::prepare(home, &s.chat, roles).unwrap();
    let mut text = "Inspect checkout and tests".to_owned();
    let submission = Submission::squad(home, &s.chat, &mut text, &pending).unwrap();
    let assignment = pending.assignment.clone();
    s.input(&s.chat, &text, false);
    submission.accepted().unwrap();
    pending.commit();
    let ids = [s.worker(), s.worker()];
    for (i, role) in ["sam", "pip"].into_iter().enumerate() {
        s.app.start_id = ids[i].clone();
        s.call(&s.chat,"start_thread",json!({"repository":"api","title":"Review","brief":"Inspect", "assignment":assignment,"role":role})).await.unwrap();
        let start = s.app.started.lock().unwrap().pop().unwrap();
        assert!(start.brief.contains(role));
        s.input(&ids[i], &start.brief, false);
        assert_eq!(
            s.proof(&ids[i]).await.unwrap()["userText"],
            "Inspect checkout and tests"
        );
    }
    super::super::super::decisions::forget_current(home, &s.project);
    for id in &ids {
        assert_eq!(
            s.proof(id).await.unwrap()["userText"],
            "Inspect checkout and tests"
        );
    }
    let saved = get(home, &s.project).unwrap().squad;
    let members = &saved.assignments[0].members;
    assert_eq!(members.len(), 2);
    for (i, id) in ids.iter().enumerate() {
        assert_eq!(members[i].thread.as_ref(), Some(id));
    }
}
