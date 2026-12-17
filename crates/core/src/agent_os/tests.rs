use super::*;

fn run(dir: &Path, args: &[&str]) {
    let mut all = vec![
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.test",
        "-c",
        "init.defaultBranch=main",
    ];
    all.extend_from_slice(args);
    git(dir, &all).unwrap();
}

fn commit(repo: &Path, text: &str, tag: Option<&str>) {
    let work = repo.join("beta").join("skills").join("work");
    std::fs::create_dir_all(&work).unwrap();
    std::fs::write(work.join("SKILL.md"), text).unwrap();
    run(repo, &["add", "."]);
    run(repo, &["commit", "-q", "-m", text]);
    if let Some(tag) = tag {
        run(repo, &["tag", tag]);
    }
}

fn skill(root: &Path) -> String {
    std::fs::read_to_string(root.join("skills").join("work").join("SKILL.md")).unwrap()
}

fn settings(repo: &Path, git_ref: Option<&str>) -> AgentOsSettings {
    AgentOsSettings {
        path: None,
        repo: Some(repo.display().to_string()),
        git_ref: git_ref.map(str::to_owned),
        folder: Some("beta".into()),
    }
}

#[test]
fn a_ref_gets_its_own_checkout_and_a_fetch_moves_only_new_threads() {
    let scratch = tempfile::tempdir().unwrap();
    let repo = scratch.path().join("agent-os");
    std::fs::create_dir_all(&repo).unwrap();
    run(&repo, &["init", "-q"]);
    commit(&repo, "one", Some("v1"));
    commit(&repo, "two", Some("v2"));
    let home = scratch.path().join("home");

    let first = work_root(&settings(&repo, Some("v1")), &home)
        .unwrap()
        .unwrap();
    assert_eq!(skill(&first), "one");
    let second = work_root(&settings(&repo, Some("v2")), &home)
        .unwrap()
        .unwrap();
    assert_eq!(skill(&second), "two");
    assert_eq!(skill(&first), "one", "the v1 folder stays as it was");

    let main = settings(&repo, Some("main"));
    let before = work_root(&main, &home).unwrap().unwrap();
    assert_eq!(skill(&before), "two");
    commit(&repo, "three", None);
    assert_eq!(
        work_root(&main, &home).unwrap().unwrap(),
        before,
        "no fetch, no change"
    );
    let fetched = fetch(&main, &home).unwrap();
    let after = PathBuf::from(fetched.folder.unwrap());
    assert_eq!(skill(&after), "three");
    assert_eq!(
        skill(&before),
        "two",
        "a running thread's folder never changes"
    );
    assert_eq!(fetched.kind, AgentOsKind::Checkout);
    assert_eq!(fetched.commit.unwrap().len(), 40);
    assert_eq!(fetched.refs, ["main", "v1", "v2"]);
}

#[test]
fn a_path_wins_and_an_unknown_ref_is_a_problem() {
    let scratch = tempfile::tempdir().unwrap();
    let repo = scratch.path().join("agent-os");
    std::fs::create_dir_all(&repo).unwrap();
    run(&repo, &["init", "-q"]);
    commit(&repo, "one", Some("v1"));
    let home = scratch.path().join("home");

    let mut local = settings(&repo, Some("v1"));
    local.path = Some("C:/code/beta".into());
    assert_eq!(
        work_root(&local, &home).unwrap(),
        Some(PathBuf::from("C:/code/beta"))
    );
    assert_eq!(source(&local, &home).kind, AgentOsKind::Path);

    let missing = source(&settings(&repo, Some("v9")), &home);
    assert!(
        missing
            .problem
            .unwrap()
            .contains("`v9` is not a branch, tag or commit")
    );
    assert_eq!(missing.refs, ["main", "v1"]);
    assert_eq!(
        source(&AgentOsSettings::default(), &home).kind,
        AgentOsKind::Unset
    );
}

fn upstream(repo: &Path) -> AgentOsSettings {
    std::fs::create_dir_all(repo).unwrap();
    run(repo, &["init", "-q"]);
    let mut target = main_settings();
    assert_eq!(
        target.repo.as_deref(),
        Some("https://github.com/sockulags/agent-os.git")
    );
    assert_eq!(target.folder.as_deref(), Some("plugins/agent-os-work"));
    assert_eq!(target.git_ref.as_deref(), Some("main"));
    assert!(official_repo(&target));
    target.repo = Some(repo.display().to_string());
    target
}

fn publish(repo: &Path, text: &str) {
    let dir = repo.join(WORK_PLUGIN).join("skills/work");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("SKILL.md"), text).unwrap();
    run(repo, &["add", "."]);
    run(repo, &["commit", "-q", "-m", "Update Work"]);
}

#[test]
fn one_click_installs_main_and_refreshes_in_place_for_new_threads() {
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path().join("upstream");
    let home = dir.path().join("new-home");
    let target = upstream(&repo);
    publish(&repo, "Work");
    let first = install(&home, target.clone()).unwrap();
    let files = SettingsFiles::new(&home);
    assert_eq!(
        crate::settings::load_from(&files.global())
            .unwrap()
            .agent_os,
        target
    );
    let initial = PathBuf::from(first.folder.unwrap());
    assert_eq!(skill(&initial), "Work");
    publish(&repo, "New Work");
    let next = install(&home, target.clone()).unwrap();
    assert_ne!(first.commit, next.commit);
    assert_eq!(skill(&initial), "Work");
    assert_eq!(
        skill(&work_root(&target, &home).unwrap().unwrap()),
        "New Work"
    );
    let log = files.log().unwrap();
    assert_eq!(log.len(), 1);
    files.undo(log[0].change.id, None).unwrap();
    assert_eq!(
        crate::settings::load_from(&files.global())
            .unwrap()
            .agent_os,
        AgentOsSettings::default()
    );
}

#[test]
fn switching_from_a_local_folder_is_one_undoable_change_even_for_sparse_settings() {
    let home = tempfile::tempdir().unwrap();
    let repo = home.path().join("upstream");
    let target = upstream(&repo);
    publish(&repo, "Work");
    let files = SettingsFiles::new(home.path());
    let original =
        serde_json::json!({"agentOs":{"path":"C:/local/beta"},"updates":{"endpoint":""}});
    std::fs::write(files.global(), original.to_string()).unwrap();
    install(home.path(), target.clone()).unwrap();
    assert_eq!(
        crate::settings::load_from(&files.global())
            .unwrap()
            .agent_os,
        target
    );
    let log = files.log().unwrap();
    assert_eq!(log.len(), 1);
    assert_eq!(log[0].change.key, "agentOs");
    files.undo(log[0].change.id, None).unwrap();
    let restored: serde_json::Value =
        serde_json::from_slice(&std::fs::read(files.global()).unwrap()).unwrap();
    assert_eq!(restored, original);
}

#[test]
fn a_bad_download_preserves_the_previous_source_and_commit() {
    let home = tempfile::tempdir().unwrap();
    let repo = home.path().join("upstream");
    let target = upstream(&repo);
    commit(&repo, "Legacy", None);
    let legacy = settings(&repo, Some("main"));
    let files = SettingsFiles::new(home.path());
    std::fs::write(
        files.global(),
        serde_json::json!({"agentOs":legacy}).to_string(),
    )
    .unwrap();
    let first = source(&legacy, home.path());
    assert!(
        install(home.path(), target.clone())
            .unwrap_err()
            .contains("SKILL.md")
    );
    assert_eq!(files.stamp(), 0);
    assert_eq!(source(&legacy, home.path()).commit, first.commit);
    assert_eq!(
        crate::settings::load_from(&files.global())
            .unwrap()
            .agent_os,
        legacy
    );
    publish(&repo, "Work");
    let good = install(home.path(), target.clone()).unwrap();
    publish(&repo, "   ");
    assert!(fetch(&target, home.path()).unwrap_err().contains("empty"));
    assert_eq!(source(&target, home.path()).commit, good.commit);
    assert_eq!(
        skill(&work_root(&target, home.path()).unwrap().unwrap()),
        "Work"
    );
}

#[test]
fn switching_cannot_replace_a_locked_path() {
    let home = tempfile::tempdir().unwrap();
    let repo = home.path().join("upstream");
    let target = upstream(&repo);
    publish(&repo, "Work");
    let files = SettingsFiles::new(home.path());
    let original = r#"{"agentOs":{"path":"old"},"settings":{"lockedKeys":["agentOs.path"]}}"#;
    std::fs::write(files.global(), original).unwrap();
    assert!(install(home.path(), target).unwrap_err().contains("locked"));
    assert_eq!(std::fs::read_to_string(files.global()).unwrap(), original);
    assert_eq!(files.stamp(), 0);
}

#[test]
fn a_newer_ref_change_blocks_undoing_the_whole_section() {
    let home = tempfile::tempdir().unwrap();
    let repo = home.path().join("upstream");
    let target = upstream(&repo);
    publish(&repo, "Work");
    let files = SettingsFiles::new(home.path());
    install(home.path(), target).unwrap();
    files
        .change(ChangeRequest {
            scope: harness_contracts::SettingScope::Global,
            project: None,
            key: "agentOs.ref",
            value: serde_json::json!("another"),
            reason: "Changed after switching",
            thread: None,
        })
        .unwrap();
    let log = files.log().unwrap();
    assert!(!log[0].can_undo);
    assert!(files.undo(log[0].change.id, None).is_err());
}

#[test]
fn an_unwritable_history_cannot_leave_the_user_with_a_different_source() {
    let home = tempfile::tempdir().unwrap();
    let repo = home.path().join("upstream");
    let target = upstream(&repo);
    publish(&repo, "Work");
    let files = SettingsFiles::new(home.path());
    let original = serde_json::json!({"agentOs":{"path":"old"}});
    std::fs::write(files.global(), original.to_string()).unwrap();
    std::fs::create_dir(home.path().join("settings-log.jsonl")).unwrap();
    assert!(install(home.path(), target).is_err());
    let restored: serde_json::Value =
        serde_json::from_slice(&std::fs::read(files.global()).unwrap()).unwrap();
    assert_eq!(restored, original);
}
