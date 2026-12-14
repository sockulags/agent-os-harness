use super::*;
use harness_contracts::MediaKind;

fn ready(launch: &ProviderDefinition) -> ProviderReport {
    serde_json::from_value(serde_json::json!({
        "provider": launch.id, "launchId": harness_core::versions::launch_id(launch),
        "command": launch.command, "status": "ready", "statusDetail": "",
        "loadSession": false, "modes": [], "gateMode": "guarded",
        "checks": [{"id":"mcpTool","title":"MCP","status":"pass","detail":""}]
    }))
    .unwrap()
}

fn install_fixture(
    home: &std::path::Path,
    package: &str,
    version: &str,
) -> Result<PathBuf, String> {
    let root = harness_core::adapters::folder(home, package, version)
        .join("node_modules")
        .join(package);
    std::fs::create_dir_all(&root).unwrap();
    let entry = root.join("index.js");
    std::fs::write(&entry, "").unwrap();
    std::fs::write(
        root.join("package.json"),
        serde_json::json!({"version":version,"bin":"index.js"}).to_string(),
    )
    .unwrap();
    Ok(entry)
}

#[test]
fn activation_rejects_a_missing_candidate_and_publishes_the_current_launch() {
    check_missing_destination(VersionAction::Activate);
}

#[test]
fn rollback_rejects_a_missing_previous_version_and_publishes_the_current_launch() {
    check_missing_destination(VersionAction::Rollback);
}

fn check_missing_destination(action: VersionAction) {
    use harness_contracts::VersionState;
    use harness_core::adapters;

    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let old = providers::builtin().remove(0);
    let (package, version) = adapters::npm_package(&old).unwrap();
    let mut new = old.clone();
    new.args[1] = format!("{package}@9.9.9");
    let old_entry = install_fixture(home, &package, &version).unwrap();
    let new_entry = install_fixture(home, &package, "9.9.9").unwrap();
    let mut catalog = ProviderCatalog {
        targets: vec![new.clone()],
        versions: Versions::default(),
    };
    let launches = adapters::resolve(home, &[old.clone(), new.clone()]);
    for (def, launch) in [&old, &new].into_iter().zip(&launches) {
        assert_eq!(launch.command, "node");
        assert!(catalog.versions.record(def, launch, ready(launch), "today"));
    }
    let (missing, active) = if action == VersionAction::Rollback {
        catalog
            .change_version(home, Some(&new.id), VersionAction::Activate, |_| Ok(()))
            .unwrap();
        assert_eq!(catalog.versions.view(&new).previous, Some(version));
        (old_entry, &launches[1])
    } else {
        assert_eq!(catalog.versions.view(&new).state, VersionState::Verified);
        (new_entry, &launches[0])
    };
    std::fs::rename(missing, home.join("uninstalled.js")).unwrap();
    let mut published = None;
    let result = catalog.change_version(home, Some(&new.id), action, |state| {
        published = Some(state.clone());
        Ok(())
    });
    assert!(result.is_err());
    let desktop = published.expect("a refused switch must publish the corrected state");
    let view = desktop.versions.view(&new);
    assert!(view.previous.is_none());
    assert!(!view.pinned);
    assert_eq!(
        view.state,
        if action == VersionAction::Rollback {
            VersionState::Current
        } else {
            VersionState::Pending
        }
    );
    let (providers, matrix) = desktop.versions.snapshot(&desktop.targets);
    assert_eq!(providers, std::slice::from_ref(active));
    assert_eq!(matrix.unwrap().providers, [ready(active)]);
}

#[tokio::test]
async fn manual_probe_keeps_the_pin_when_the_installed_launch_disappears() {
    use harness_core::adapters;
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let selected = providers::builtin().remove(0);
    let (package, version) = adapters::npm_package(&selected).unwrap();
    let entry = install_fixture(home, &package, &version).unwrap();
    let node = adapters::resolve(home, std::slice::from_ref(&selected)).remove(0);
    assert_eq!(node.command, "node");
    let mut versions = Versions::default();
    assert!(versions.record(&selected, &node, ready(&node), "today"));
    versions.change(&selected, VersionAction::Pin).unwrap();
    let mut upgrade = selected.clone();
    upgrade.args[1] = format!("{package}@9.9.9");
    let desktop = ProviderCatalog {
        targets: vec![upgrade.clone()],
        versions,
    };
    std::fs::rename(entry, home.join("uninstalled.js")).unwrap();

    for provider in [Some(selected.id.as_str()), None] {
        let mut published = None;
        desktop
            .clone()
            .run_checks(
                home,
                provider,
                None,
                |launch| {
                    assert_eq!(launch, selected);
                    let mut failed = ready(&launch);
                    failed.gate_mode = None;
                    std::future::ready(failed)
                },
                |catalog| {
                    published = Some(catalog.clone());
                    Ok(())
                },
            )
            .await
            .unwrap();
        let catalog = published.unwrap();
        let view = catalog.versions.view(&upgrade);
        assert!(view.pinned);
        assert!(view.active.is_none());
        assert!(view.problem.is_some());
        assert_eq!(
            catalog.versions.installation_targets(&catalog.targets),
            std::slice::from_ref(&selected)
        );
    }
}

#[tokio::test]
async fn restart_reinstalls_the_missing_pinned_version_instead_of_the_configured_upgrade() {
    check_pinned_restart(false).await;
}

#[tokio::test]
async fn reinstall_publishes_the_restored_pin_without_a_probe_after_fallback_failure() {
    check_pinned_restart(true).await;
}

fn restart_without_installation(
    home: &std::path::Path,
    pinned: bool,
) -> (ProviderDefinition, ProviderCatalog) {
    use harness_core::adapters;

    let selected = providers::builtin().remove(0);
    let (package, version) = adapters::npm_package(&selected).unwrap();
    let mut upgrade = selected.clone();
    upgrade.args[1] = format!("{package}@9.9.9");
    let targets = vec![upgrade];

    let entry = install_fixture(home, &package, &version).unwrap();
    let node = adapters::resolve(home, std::slice::from_ref(&selected)).remove(0);
    assert_eq!(node.command, "node");
    let mut saved = Versions::default();
    assert!(saved.record(&selected, &node, ready(&node), "yesterday"));
    if pinned {
        saved.change(&selected, VersionAction::Pin).unwrap();
    }
    saved.save(home).unwrap();
    std::fs::rename(entry, home.join("uninstalled.js")).unwrap();

    let versions = Versions::load(home, &targets, None).unwrap();
    (selected, ProviderCatalog { targets, versions })
}

#[tokio::test]
async fn unpinned_restart_retries_the_selected_version_after_a_failed_fallback() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let (selected, mut catalog) = restart_without_installation(home, false);
    let upgrade = catalog.targets[0].clone();
    let mut checked = Vec::new();
    for fail in [true, false] {
        catalog
            .run_checks(
                home,
                None,
                Some(VersionAction::Background),
                |launch| {
                    let mut report = ready(&launch);
                    if fail {
                        report.gate_mode = None;
                    }
                    checked.push(launch);
                    std::future::ready(report)
                },
                |state| state.versions.save(home),
            )
            .await
            .unwrap();
        catalog.versions = Versions::load(home, &catalog.targets, None).unwrap();
        let view = catalog.versions.view(&upgrade);
        assert!(!view.pinned);
        if fail {
            assert!(view.active.is_none());
            assert_eq!(catalog.versions.active_launch(&upgrade), selected);
        }
    }
    assert_eq!(checked, [selected.clone(), selected.clone(), upgrade]);
    let (launches, matrix) = catalog.versions.snapshot(&catalog.targets);
    assert_eq!(matrix.unwrap().providers, [ready(&selected)]);
    assert_eq!(launches, [selected]);
}

#[tokio::test]
async fn explicit_sync_verifies_an_upgrade_when_the_selected_fallback_fails_twice() {
    use harness_contracts::VersionState;

    for sync_all in [false, true] {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let (selected, mut catalog) = restart_without_installation(home, false);
        let upgrade = catalog.targets[0].clone();
        std::fs::write(
            home.join("providers.json"),
            serde_json::to_vec(&catalog.targets).unwrap(),
        )
        .unwrap();
        let mut checked = Vec::new();
        for action in [VersionAction::Background, VersionAction::Sync] {
            catalog
                .run_checks(
                    home,
                    (!sync_all).then_some(selected.id.as_str()),
                    Some(action),
                    |launch| {
                        let mut report = ready(&launch);
                        if launch == selected {
                            report.gate_mode = None;
                        }
                        if launch.id == selected.id {
                            checked.push(launch);
                        }
                        std::future::ready(report)
                    },
                    |state| state.versions.save(home),
                )
                .await
                .unwrap();
        }
        assert_eq!(
            checked,
            [selected.clone(), selected.clone(), upgrade.clone()]
        );
        let view = catalog.versions.view(&upgrade);
        assert!(view.active.is_none());
        assert_eq!(catalog.versions.active_launch(&upgrade), selected);
        assert_eq!(view.state, VersionState::Verified);
        catalog
            .change_version(
                home,
                Some(&selected.id),
                VersionAction::Activate,
                |_| Ok(()),
            )
            .unwrap();
        assert_eq!(catalog.versions.active_launch(&upgrade), upgrade);
    }
}

async fn check_pinned_restart(fail_fallback: bool) {
    use harness_core::adapters;

    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let (selected, mut catalog) = restart_without_installation(home, true);
    let upgrade = catalog.targets[0].clone();
    let (package, version) = adapters::npm_package(&selected).unwrap();
    let install = catalog.versions.installation_targets(&catalog.targets);
    assert_eq!(install, std::slice::from_ref(&selected));
    let (launches, matrix) = catalog.versions.snapshot(&catalog.targets);
    assert_eq!(launches, std::slice::from_ref(&selected));
    assert!(matrix.is_none());
    let mut desktop = catalog.clone();
    let mut checked = Vec::new();
    let mut probe = |launch: ProviderDefinition| {
        let mut report = ready(&launch);
        if fail_fallback && launch == selected {
            report.gate_mode = None;
        }
        checked.push(launch);
        std::future::ready(report)
    };
    catalog
        .run_checks(
            home,
            None,
            Some(VersionAction::Background),
            &mut probe,
            |state| {
                desktop = state.clone();
                Ok(())
            },
        )
        .await
        .unwrap();
    assert_eq!(
        desktop.versions.view(&upgrade).problem.is_some(),
        fail_fallback
    );

    let mut pending = Vec::new();
    let errors = adapters::install_missing(home, &install, install_fixture, |id| pending.push(id));
    assert!(errors.is_empty());
    assert_eq!(pending, std::slice::from_ref(&selected.id));
    let node = adapters::resolve(home, std::slice::from_ref(&selected)).remove(0);
    assert_eq!(node.command, "node");
    desktop
        .clone()
        .run_checks(
            home,
            Some(&pending[0]),
            Some(VersionAction::Background),
            &mut probe,
            |state| {
                desktop = state.clone();
                Ok(())
            },
        )
        .await
        .unwrap();
    if fail_fallback {
        assert_eq!(checked, [selected]);
    } else {
        assert_eq!(checked, [selected, node.clone()]);
    }
    assert!(adapters::entry(home, &package, "9.9.9").is_none());
    let view = desktop.versions.view(&upgrade);
    assert!(view.pinned);
    assert_eq!(view.active, Some(version));
    assert!(view.problem.is_none());
    let (launches, matrix) = desktop.versions.snapshot(&desktop.targets);
    assert_eq!(launches, std::slice::from_ref(&node));
    assert_eq!(matrix.unwrap().providers, [ready(&node)]);
    desktop
        .run_checks(
            home,
            None,
            Some(VersionAction::Background),
            |launch| std::future::ready(ready(&launch)),
            |_| panic!("unchanged background pass should not publish"),
        )
        .await
        .unwrap();
}

#[tokio::test]
async fn shared_installation_after_first_background_pass_checks_both_providers() {
    use harness_core::adapters;
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let first = providers::builtin().remove(0);
    let mut second = first.clone();
    second.id = "claude-work".into();
    second.args.push("--work".into());
    let mut catalog = ProviderCatalog {
        targets: vec![first, second],
        versions: Versions::default(),
    };
    let mut launches = Vec::new();
    let mut probe = |launch: ProviderDefinition| {
        let report = ready(&launch);
        launches.push(launch);
        std::future::ready(report)
    };
    catalog
        .run_checks(
            home,
            None,
            Some(VersionAction::Background),
            &mut probe,
            |_| Ok(()),
        )
        .await
        .unwrap();
    assert_eq!(
        catalog.versions.snapshot(&catalog.targets).0,
        catalog.targets
    );

    let mut pending = Vec::new();
    let mut installs = 0;
    let errors = adapters::install_missing(
        home,
        &catalog.targets,
        |home, package, version| {
            installs += 1;
            install_fixture(home, package, version)
        },
        |id| pending.push(id),
    );
    assert!(errors.is_empty());
    assert_eq!(installs, 1);
    assert_eq!(pending, ["claude", "claude-work"]);
    for id in pending {
        catalog
            .run_checks(
                home,
                Some(&id),
                Some(VersionAction::Background),
                &mut probe,
                |_| Ok(()),
            )
            .await
            .unwrap();
    }

    let nodes = adapters::resolve(home, &catalog.targets);
    assert!(nodes.iter().all(|launch| launch.command == "node"));
    assert_eq!(launches, [catalog.targets.clone(), nodes.clone()].concat());
    let (providers, matrix) = catalog.versions.snapshot(&catalog.targets);
    assert_eq!(providers, nodes);
    assert_eq!(
        matrix.unwrap().providers,
        nodes.iter().map(ready).collect::<Vec<_>>()
    );
    let errors = adapters::install_missing(home, &catalog.targets, install_fixture, |_| {
        panic!("already installed")
    });
    assert!(errors.is_empty());
}

#[tokio::test]
async fn background_checks_installation_after_catalog_load_before_pending_upgrade() {
    use harness_contracts::VersionState;
    use harness_core::adapters;

    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let old = providers::builtin().remove(0);
    let (package, version) = adapters::npm_package(&old).unwrap();
    let mut new = old.clone();
    new.args[1] = format!("{package}@9.9.9");
    let mut saved = Versions::default();
    assert!(saved.record(&old, &old, ready(&old), "yesterday"));
    saved.save(home).unwrap();

    let targets = vec![new.clone()];
    let versions = Versions::load(home, &targets, None).unwrap();
    let mut catalog = ProviderCatalog { targets, versions };
    install_fixture(home, &package, &version).unwrap();
    let node = adapters::resolve(home, &[old]).remove(0);
    assert_eq!(node.command, "node");
    for expected in [vec![node.clone(), new.clone()], Vec::new()] {
        let mut launches = Vec::new();
        catalog
            .run_checks(
                home,
                None,
                Some(VersionAction::Background),
                |launch| {
                    let report = ready(&launch);
                    launches.push(launch);
                    std::future::ready(report)
                },
                |_| Ok(()),
            )
            .await
            .unwrap();
        assert_eq!(launches, expected);
        assert_eq!(
            catalog.versions.snapshot(&catalog.targets).0,
            std::slice::from_ref(&node)
        );
        assert_eq!(catalog.versions.view(&new).state, VersionState::Verified);
    }
}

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

mod messages;
