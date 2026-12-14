use super::*;

#[test]
fn sync_reloads_one_or_all_targets_without_losing_the_last_valid_configuration() {
    let home = tempfile::tempdir().unwrap();
    let file = home.path().join("providers.json");
    let initial = read_providers(home.path()).unwrap();
    let mut catalog = ProviderCatalog {
        targets: initial.clone(),
        versions: Versions::default(),
    };
    let mut changed = initial.clone();
    changed[0].args[1] = "@agentclientprotocol/claude-agent-acp@9.9.9".into();
    changed[1].args[1] = "@agentclientprotocol/codex-acp@8.8.8".into();
    std::fs::write(&file, serde_json::to_vec(&changed).unwrap()).unwrap();
    catalog.reload(home.path(), Some("codex")).unwrap();
    assert_eq!(catalog.targets[0], initial[0]);
    assert_eq!(catalog.targets[1], changed[1]);
    catalog.reload(home.path(), None).unwrap();
    assert_eq!(catalog.targets, changed);
    std::fs::write(&file, "{").unwrap();
    assert!(catalog.reload(home.path(), None).is_err());
    assert_eq!(catalog.targets, changed);
}
