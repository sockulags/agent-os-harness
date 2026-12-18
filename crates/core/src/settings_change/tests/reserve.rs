use super::*;

#[test]
fn agent_cannot_clear_parent_or_replace_provider_policy() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    for key in [
        "roles",
        "roles.allowedProviders",
        "roles.reserveModels",
        "roles.reserveModels.reader.model",
    ] {
        let error = files.change(request(key, Value::Null)).unwrap_err();
        assert!(error.contains("only be changed by the user"), "{error}");
    }
    let mut edit = request(
        "roles.allowedProviders",
        serde_json::json!(["codex", "codex"]),
    );
    edit.thread = None;
    assert!(files.change(edit).is_err());
    assert!(!files.global().exists());
}

#[test]
fn reserve_models_are_editable_as_one_global_preference() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    let key = "roles.reserveModels";
    assert!(
        files
            .page()
            .unwrap()
            .values
            .iter()
            .any(|entry| entry.key == key)
    );
    let value = serde_json::json!({"reader":{"provider":"fake","model":"strong"}});
    let mut edit = request(key, value.clone());
    edit.thread = None;
    files.change(edit).unwrap();
    let page = files.page().unwrap();
    let rows: Vec<_> = page
        .values
        .iter()
        .filter(|v| v.key.starts_with(key))
        .collect();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].value, value.to_string());
}
