use super::*;

fn request<'a>(key: &'a str, value: Value) -> ChangeRequest<'a> {
    ChangeRequest {
        scope: SettingScope::Global,
        project: None,
        key,
        value,
        reason: "testing",
        thread: Some("t1".into()),
    }
}

fn user(key: &str, value: Value) -> ChangeRequest<'_> {
    ChangeRequest {
        thread: None,
        ..request(key, value)
    }
}

fn file(path: &Path) -> Value {
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

mod categories;
mod fields;
mod reserve;

#[test]
fn a_change_is_checked_written_logged_and_undone() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());

    let change = files
        .change(request("workers.maxParallel", serde_json::json!(4)))
        .unwrap();
    assert_eq!(change.id, 1);
    assert_eq!(change.before, None);
    assert_eq!(change.after.as_deref(), Some("4"));
    assert_eq!(
        file(&files.global()),
        serde_json::json!({"workers": {"maxParallel": 4}})
    );
    let settings = crate::settings::load_from(&files.global()).unwrap();
    assert_eq!(settings.workers.max_parallel, 4);

    files
        .change(request(
            "roles.builder.provider",
            serde_json::json!("codex"),
        ))
        .unwrap();
    let undone = files.undo(1, None).unwrap();
    assert_eq!(undone.undoes, Some(1));
    assert_eq!(undone.thread, None);
    assert_eq!(
        file(&files.global()),
        serde_json::json!({"roles": {"builder": {"provider": "codex"}}})
    );

    let log = files.log().unwrap();
    assert_eq!(log.len(), 3);
    assert!(!log[0].can_undo);
    assert_eq!(log[0].undone_by, Some(3));
    assert!(log[1].can_undo);
    assert!(
        !log[2].can_undo,
        "an undo is not undone; change the value again"
    );
    assert!(files.undo(1, None).unwrap_err().contains("undone already"));
}

#[test]
fn undo_is_refused_once_the_key_changed_again() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    files
        .change(request("checks.tailLines", serde_json::json!(10)))
        .unwrap();
    files
        .change(request("checks.tailLines", serde_json::json!(20)))
        .unwrap();
    let error = files.undo(1, None).unwrap_err();
    assert!(error.contains("in change 2"), "{error}");
    files.undo(2, None).unwrap();
    assert_eq!(
        file(&files.global()),
        serde_json::json!({"checks": {"tailLines": 10}})
    );
}

#[test]
fn the_agent_cannot_loosen_its_own_gate_but_the_user_can() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    for key in [
        "gate.confirmPatterns",
        "gate",
        "roles.reviewerOtherProvider",
        "settings.agentLockedKeys",
    ] {
        let error = files
            .change(request(key, serde_json::json!([])))
            .unwrap_err();
        assert!(error.contains("only be changed by the user"), "{error}");
    }
    assert!(files.log().unwrap().is_empty());

    let mut by_user = request("gate.confirmPatterns", serde_json::json!(["^npm publish"]));
    by_user.thread = None;
    files.change(by_user).unwrap();
    files
        .change(request(
            "roles.builder.provider",
            serde_json::json!("codex"),
        ))
        .unwrap();
    assert_eq!(files.log().unwrap().len(), 2);
}

#[test]
fn bad_values_unknown_and_locked_keys_change_nothing() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    for (key, value, expected) in [
        (
            "workers.maxParallel",
            serde_json::json!("many"),
            "cannot be",
        ),
        ("workers.maxParalel", serde_json::json!(3), "not a setting"),
        (
            "roles.builder.provdier",
            serde_json::json!("codex"),
            "not a setting",
        ),
        (
            "updates.endpoint",
            serde_json::json!("https://x.test"),
            "locked",
        ),
        ("mcp.port", serde_json::json!(1), "locked"),
        ("settings.lockedKeys", serde_json::json!([]), "locked"),
        ("workers..x", serde_json::json!(1), "not a settings key"),
    ] {
        let error = files.change(request(key, value)).unwrap_err();
        assert!(error.contains(expected), "{key}: {error}");
    }
    assert!(!files.global().exists());
    assert!(files.log().unwrap().is_empty());

    let mut no_reason = request("workers.maxParallel", serde_json::json!(2));
    no_reason.reason = " ";
    assert!(files.change(no_reason).unwrap_err().contains("say why"));
}

#[test]
fn a_project_change_goes_to_the_project_file_and_null_removes_a_key() {
    let home = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    let mut change = request("checks.commands.test", serde_json::json!("cargo test"));
    change.scope = SettingScope::Project;
    change.project = Some(project.path());
    files.change(change).unwrap();
    let local = project.path().join(".harness").join("settings.json");
    assert_eq!(
        file(&local),
        serde_json::json!({"checks": {"commands": {"test": "cargo test"}}})
    );
    assert!(!files.global().exists());

    let mut clear = request("checks.commands.test", Value::Null);
    clear.scope = SettingScope::Project;
    clear.project = Some(project.path());
    let cleared = files.change(clear).unwrap();
    assert_eq!(cleared.after, None);
    assert_eq!(file(&local), serde_json::json!({}));

    let mut without = request("checks.tailLines", serde_json::json!(5));
    without.scope = SettingScope::Project;
    assert!(files.change(without).unwrap_err().contains("no project"));
}

#[test]
fn the_stamp_grows_with_each_change_and_project_keys_are_dotted() {
    let home = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    assert_eq!(files.stamp(), 0);
    files
        .change(ChangeRequest {
            scope: SettingScope::Project,
            project: Some(project.path()),
            ..request("checks.commands.test", Value::from("pnpm test"))
        })
        .unwrap();
    let first = files.stamp();
    assert!(first > 0);
    files
        .change(request("workers.maxParallel", Value::from(2)))
        .unwrap();
    assert!(files.stamp() > first);
    assert_eq!(
        SettingsFiles::project_keys(project.path()).unwrap(),
        ["checks.commands.test"]
    );
}

#[test]
fn the_page_lists_every_key_marks_the_file_and_locks_and_shows_the_log_newest_first() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    files
        .change(request("workers.maxParallel", Value::from(2)))
        .unwrap();
    files
        .change(request("workers.maxParallel", Value::from(3)))
        .unwrap();
    let page = files.page().unwrap();
    let value = |key: &str| page.values.iter().find(|value| value.key == key).unwrap();
    assert_eq!(value("workers.maxParallel").value, "3");
    assert!(value("workers.maxParallel").in_file);
    assert!(!value("workers.waitSeconds").in_file);
    assert!(value("mcp.port").locked);
    assert!(value("settings.lockedKeys").locked);
    let ids: Vec<(u64, bool)> = page
        .log
        .iter()
        .map(|line| (line.change.id, line.can_undo))
        .collect();
    assert_eq!(ids, [(2, true), (1, false)]);
}

#[test]
fn typed_text_is_json_or_a_string() {
    assert_eq!(typed_value("3"), Value::from(3));
    assert_eq!(typed_value("pnpm test"), Value::from("pnpm test"));
    assert_eq!(typed_value("[\"a\"]"), serde_json::json!(["a"]));
    assert_eq!(typed_value("null"), Value::Null);
}

#[test]
fn a_pattern_that_cannot_be_read_is_refused_and_leaves_the_file_alone() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    // The user's own edit: agents cannot change these keys at all.
    let edit = |key, value| {
        files.change(ChangeRequest {
            thread: None,
            ..request(key, value)
        })
    };
    let good = serde_json::json!(["^make release"]);
    edit("gate.confirmPatterns", good.clone()).unwrap();
    for key in ["gate.confirmPatterns", "gate.workerRefusePatterns"] {
        let error = edit(key, serde_json::json!(["ok", "rm ("])).unwrap_err();
        assert!(error.starts_with("`rm (` is not a valid"), "{error}");
        assert!(error.contains("unclosed group"), "{error}");
    }
    assert_eq!(
        file(&files.global()),
        serde_json::json!({"gate": {"confirmPatterns": good}})
    );

    // A file edited by hand can already hold one. It must not lock the other settings.
    std::fs::write(files.global(), r#"{"gate":{"confirmPatterns":["["]}}"#).unwrap();
    edit("gate.planFirst", serde_json::json!(false)).unwrap();
    edit("gate.confirmPatterns", Value::Null).unwrap();
}
