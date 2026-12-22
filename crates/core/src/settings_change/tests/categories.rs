use super::*;
use harness_contracts::{CommandCategory::*, CommandPermission::*};
use serde_json::json;

fn user<'a>(key: &'a str, value: Value) -> ChangeRequest<'a> {
    ChangeRequest {
        thread: None,
        ..request(key, value)
    }
}

const ISSUES: &str = "gate.permissions.githubIssues";

#[test]
fn permissions_save_independently_and_restore_the_previous_policy() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    let page = files.page().unwrap();
    assert_eq!(page.command_permissions.len(), 12);
    for row in page.command_permissions {
        assert_eq!(row.selected, None);
        assert_eq!(
            row.inherited,
            Some(if row.category == GitPush { Allow } else { Ask })
        );
    }
    let change = files.change(user(ISSUES, json!("allow"))).unwrap();
    files
        .change(user("gate.permissions.forcePush", json!("deny")))
        .unwrap();
    let page = files.page().unwrap();
    assert!(
        !page
            .values
            .iter()
            .any(|v| v.key.starts_with("gate.permissions"))
    );
    let row = page
        .command_permissions
        .iter()
        .find(|r| r.category == GithubIssues)
        .unwrap();
    assert_eq!((row.selected, row.inherited), (Some(Allow), Some(Ask)));
    files.undo(change.id, None).unwrap();
    let gate = crate::settings::load_from(&files.global()).unwrap().gate;
    assert_eq!(gate.permissions, [(ForcePush, Deny)].into());
    files
        .change(user("gate.permissions.forcePush", Value::Null))
        .unwrap();
    assert!(file(&files.global()).get("gate").is_none());
    assert!(files.change(user(ISSUES, json!("yes"))).is_err());
    assert!(
        files
            .change(user("gate.permissions.typo", json!("ask")))
            .is_err()
    );
}

#[test]
fn projects_and_agents_cannot_override_the_users_choices() {
    let home = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    std::fs::write(files.global(), r#"{"settings":{"agentLockedKeys":[]}}"#).unwrap();
    files.change(user(ISSUES, json!("deny"))).unwrap();
    for key in [
        "gate",
        "gate.permissions",
        ISSUES,
        "gate.confirmPatterns",
        "mcpServers",
        "projectServers",
        "threads",
        "threads.defaultTrust",
        "settings.agentLockedKeys",
    ] {
        assert!(files.change(request(key, Value::Null)).is_err());
    }
    assert!(
        files
            .change(ChangeRequest {
                scope: SettingScope::Project,
                project: Some(project.path()),
                ..user(ISSUES, json!("allow"))
            })
            .is_err()
    );
    let path = crate::settings::project_file(project.path());
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(
        path,
        r#"{"gate":{"permissions":{"githubIssues":"allow"},"confirmPatterns":[]}}"#,
    )
    .unwrap();
    let gate = crate::settings::load_for_project(&files.global(), Some(project.path()))
        .unwrap()
        .gate;
    assert_eq!(gate.permissions[&GithubIssues], Deny);
    assert_eq!(
        gate.confirm_patterns,
        harness_contracts::GateSettings::default().confirm_patterns
    );
}

#[test]
fn locks_and_mixed_legacy_choices_are_visible() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    let old = harness_contracts::GateSettings::default();
    assert_eq!(
        (old.confirm_patterns.len(), old.worker_refuse_patterns.len()),
        (22, 23)
    );
    std::fs::write(
        files.global(),
        json!({
            "settings":{"lockedKeys":[ISSUES]},
            "gate":{"confirmPatterns":[old.confirm_patterns[0]]}
        })
        .to_string(),
    )
    .unwrap();
    let rows = files.page().unwrap().command_permissions;
    assert!(
        rows.iter()
            .any(|r| r.category == Merge && r.inherited.is_none())
    );
    assert!(
        rows.iter()
            .any(|r| r.category == GithubIssues && r.locked && r.inherited == Some(Allow))
    );
    assert!(files.change(user(ISSUES, json!("deny"))).is_err());
}

#[test]
fn a_failed_log_write_does_not_leave_an_unreported_allow() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    std::fs::create_dir(files.log_file()).unwrap();
    assert!(files.change(user(ISSUES, json!("allow"))).is_err());
    assert!(
        crate::settings::load_from(&files.global())
            .unwrap()
            .gate
            .permissions
            .is_empty()
    );
}
