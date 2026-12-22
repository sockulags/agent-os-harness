use super::*;
use harness_contracts::{CheckId, CheckResult, CheckStatus, ProviderStatus, VersionAction::*};

fn report(def: &ProviderDefinition) -> ProviderReport {
    ProviderReport {
        provider: def.id.clone(),
        launch_id: Some(launch_id(def)),
        command: format!("{} {}", def.command, def.args.join(" ")),
        status: ProviderStatus::Ready,
        status_detail: String::new(),
        agent: None,
        protocol_version: None,
        load_session: false,
        modes: vec![],
        gate_mode: Some("guarded".into()),
        read_only_mode: None,
        models: vec![],
        default_model: None,
        thought_levels: vec![],
        default_thought_level: None,
        checks: vec![CheckResult {
            id: CheckId::McpTool,
            title: String::new(),
            status: CheckStatus::Pass,
            detail: String::new(),
            ms: None,
        }],
        peak_memory_bytes: None,
        cpu_time_ms: None,
    }
}

#[test]
fn candidate_failure_restart_switch_and_rollback_preserve_the_verified_launch() {
    let home = tempfile::tempdir().unwrap();
    let old = crate::providers::builtin().remove(0);
    let new = at(&old, "9.9.9");
    let mut v = Versions::default();
    v.record(&old, &old, report(&old), "yesterday");
    assert!(v.check_targets(&old, Background).is_empty());
    assert!(v.check_targets(&old, Sync).is_empty());
    assert_eq!(
        v.check_targets(&new, Background),
        std::slice::from_ref(&new)
    );
    v.change(&new, Pin).unwrap();
    assert!(v.check_targets(&new, Background).is_empty());
    assert!(v.check_targets(&new, Sync).is_empty());
    assert_eq!(
        v.installation_targets(std::slice::from_ref(&new)),
        std::slice::from_ref(&old)
    );
    v.change(&new, Unpin).unwrap();
    assert_eq!(
        v.installation_targets(std::slice::from_ref(&new)),
        [old.clone(), new.clone()]
    );
    v.save(home.path()).unwrap();
    let defs = std::slice::from_ref(&new);
    let mut v = Versions::load(home.path(), defs, None).unwrap();
    assert_eq!(v.view(&new).state, VersionState::Pending);
    assert_eq!(v.snapshot(defs).0, std::slice::from_ref(&old));
    let mut failed = report(&new);
    failed.checks.clear();
    v.record(&new, &new, failed, "today");
    assert_eq!(v.view(&new).state, VersionState::Failed);
    assert!(v.change(&new, Activate).is_err());
    assert!(v.check_targets(&new, Background).is_empty());
    assert_eq!(v.check_targets(&new, Sync), std::slice::from_ref(&new));
    assert_eq!(v.snapshot(defs).1.unwrap().providers, [report(&old)]);
    v.record(&new, &new, report(&new), "today");
    assert_eq!(v.view(&new).state, VersionState::Verified);
    v.change(&new, Pin).unwrap();
    assert!(v.change(&new, Activate).is_err());
    v.change(&new, Unpin).unwrap();
    v.change(&new, Activate).unwrap();
    assert_eq!(v.snapshot(defs).0, defs);
    assert!(v.kept(&new).contains(&old), "rollback needs its adapter");
    v.change(&new, Rollback).unwrap();
    v.save(home.path()).unwrap();
    let v = Versions::load(home.path(), defs, None).unwrap();
    assert!(v.view(&new).pinned);
    assert_eq!(v.snapshot(defs).0, [old]);
    assert_eq!(v.view(&new).state, VersionState::Verified);
}

fn install_adapter(home: &Path, def: &ProviderDefinition) {
    let (package, version) = adapters::npm_package(def).unwrap();
    let root = adapters::folder(home, &package, &version)
        .join("node_modules")
        .join(package);
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("index.js"), "").unwrap();
    std::fs::write(
        root.join("package.json"),
        serde_json::json!({"version": version, "bin": "index.js"}).to_string(),
    )
    .unwrap();
}

#[test]
fn a_failed_fallback_does_not_unpin_a_missing_installation() {
    let home = tempfile::tempdir().unwrap();
    let old = crate::providers::builtin().remove(0);
    let new = at(&old, "9.9.9");
    let defs = std::slice::from_ref(&new);
    let mut v = Versions::default();
    install_adapter(home.path(), &old);
    let node = adapters::resolve(home.path(), std::slice::from_ref(&old)).remove(0);
    assert!(v.record(&old, &node, report(&node), "yesterday"));
    v.change(&old, Pin).unwrap();
    let missing = tempfile::tempdir().unwrap();
    v.revalidate(missing.path(), defs);
    let mut failed = report(&old);
    failed.gate_mode = None;
    assert!(!v.record(&old, &old, failed, "today"));
    assert!(v.view(&new).pinned);
    assert!(v.view(&new).problem.is_some());
    assert!(v.view(&new).active.is_none());
    assert_eq!(v.installation_targets(defs), std::slice::from_ref(&old));
    v.revalidate(home.path(), defs);
    assert_eq!(v.snapshot(defs).0, [node]);
    assert!(v.check_targets(&new, Background).is_empty());
}

#[test]
fn rollback_is_hidden_until_the_changed_active_launch_is_verified() {
    let home = tempfile::tempdir().unwrap();
    let old = crate::providers::builtin().remove(0);
    let new = at(&old, "9.9.9");
    let defs = std::slice::from_ref(&new);
    let mut v = Versions::default();
    assert!(v.record(&old, &old, report(&old), "yesterday"));
    assert!(v.record(&new, &new, report(&new), "yesterday"));
    v.change(&new, Activate).unwrap();
    assert_eq!(v.view(&new).previous, Some(version(&old)));

    install_adapter(home.path(), &new);
    v.revalidate(home.path(), defs);
    assert!(v.view(&new).active.is_none());
    assert!(v.view(&new).previous.is_none());
    assert!(v.change(&new, Rollback).is_err());

    let node = adapters::resolve(home.path(), defs).remove(0);
    assert!(v.record(&new, &node, report(&node), "today"));
    assert_eq!(v.view(&new).previous, Some(version(&old)));
    v.change(&new, Rollback).unwrap();
    assert_eq!(v.active_launch(&new), old);
}

#[test]
fn activating_a_candidate_does_not_offer_an_unverified_launch_for_rollback() {
    let home = tempfile::tempdir().unwrap();
    let old = crate::providers::builtin().remove(0);
    let new = at(&old, "9.9.9");
    let defs = std::slice::from_ref(&new);
    let mut v = Versions::default();
    assert!(v.record(&old, &old, report(&old), "yesterday"));
    assert!(v.record(&new, &new, report(&new), "yesterday"));
    v.save(home.path()).unwrap();
    install_adapter(home.path(), &old);
    let mut v = Versions::load(home.path(), defs, None).unwrap();
    assert!(v.view(&new).active.is_none());
    assert_eq!(v.view(&new).state, VersionState::Verified);
    v.change(&new, Activate).unwrap();
    assert!(v.view(&new).previous.is_none());
    assert!(v.change(&new, Rollback).is_err());
    assert_eq!(v.snapshot(defs).1.unwrap().providers, [report(&new)]);
}

#[test]
fn installed_node_launch_requires_its_own_approval_after_restart() {
    let home = tempfile::tempdir().unwrap();
    let def = crate::providers::builtin().remove(0);
    let defs = std::slice::from_ref(&def);
    let mut v = Versions::default();
    v.record(&def, &def, report(&def), "yesterday");
    v.save(home.path()).unwrap();
    install_adapter(home.path(), &def);
    let node = adapters::resolve(home.path(), defs).remove(0);
    assert_eq!(node.command, "node");
    let mut v = Versions::load(home.path(), defs, None).unwrap();
    assert_eq!(
        v.check_targets(&def, Background),
        std::slice::from_ref(&def)
    );
    assert!(v.snapshot(defs).1.is_none());
    v.record(&def, &node, report(&node), "today");
    v.save(home.path()).unwrap();
    let v = Versions::load(home.path(), defs, None).unwrap();
    assert!(v.check_targets(&def, Background).is_empty());
    let (launches, matrix) = v.snapshot(defs);
    assert_eq!(launches, std::slice::from_ref(&node));
    assert_eq!(matrix.unwrap().providers, [report(&node)]);
}

#[test]
fn one_sync_rechecks_the_installed_active_launch_then_verifies_the_new_target() {
    for action in [Sync, Background] {
        let home = tempfile::tempdir().unwrap();
        let old = crate::providers::builtin().remove(0);
        let new = at(&old, "9.9.9");
        let defs = std::slice::from_ref(&new);
        let mut v = Versions::default();
        v.record(&old, &old, report(&old), "yesterday");
        install_adapter(home.path(), &old);
        v.revalidate(home.path(), defs);

        let mut checked = Vec::new();
        for target in v.check_targets(&new, action) {
            let launch = adapters::resolve(home.path(), std::slice::from_ref(&target)).remove(0);
            assert!(v.record(&target, &launch, report(&launch), "today"));
            checked.push(target);
        }
        assert_eq!(checked, [old.clone(), new.clone()]);
        assert_eq!(v.view(&new).state, VersionState::Verified);
        assert_eq!(v.active_launch(&new), old);
        assert_eq!(v.snapshot(defs).0[0].command, "node");
        assert!(v.check_targets(&new, action).is_empty());
    }
}

#[test]
fn installation_rechecks_the_pinned_version_and_invalidates_unmatched_candidates() {
    let home = tempfile::tempdir().unwrap();
    let old = crate::providers::builtin().remove(0);
    let new = at(&old, "9.9.9");
    let defs = std::slice::from_ref(&new);
    let mut v = Versions::default();
    v.record(&old, &old, report(&old), "yesterday");
    v.record(&new, &new, report(&new), "yesterday");
    v.change(&new, Pin).unwrap();
    install_adapter(home.path(), &old);
    install_adapter(home.path(), &new);

    assert_eq!(v.snapshot(defs).0, std::slice::from_ref(&old));
    v.revalidate(home.path(), defs);
    assert!(v.snapshot(defs).1.is_none());
    assert_eq!(v.check_targets(&new, Sync), std::slice::from_ref(&old));
    let node = adapters::resolve(home.path(), std::slice::from_ref(&old)).remove(0);
    v.record(&old, &node, report(&old), "today");
    assert!(v.snapshot(defs).1.is_none());
    v.record(&old, &node, report(&node), "today");
    assert!(v.view(&new).pinned);
    assert_eq!(v.snapshot(defs).0, [node]);
    v.change(&new, Unpin).unwrap();
    assert!(v.change(&new, Activate).is_err());
    assert_eq!(v.check_targets(&new, Sync), [new]);
}

#[test]
fn failed_active_probe_preserves_a_verified_upgrade_across_restart() {
    let home = tempfile::tempdir().unwrap();
    let old = crate::providers::builtin().remove(0);
    let new = at(&old, "9.9.9");
    let mut v = Versions::default();
    v.record(&old, &old, report(&old), "yesterday");
    v.record(&new, &new, report(&new), "today");
    let mut failed = report(&old);
    failed.gate_mode = None;
    v.record(&old, &old, failed, "today");
    v.save(home.path()).unwrap();
    let mut v = Versions::load(home.path(), std::slice::from_ref(&new), None).unwrap();
    assert_eq!(v.view(&new).state, VersionState::Verified);
    assert!(v.view(&new).active.is_none());
    assert_eq!(v.view(&old).state, VersionState::Failed);
    v.change(&new, Activate).unwrap();
    assert_eq!(v.active_launch(&new), new);
    assert!(v.change(&new, Rollback).is_err());
}

#[test]
fn ambiguous_arguments_cannot_import_approval() {
    let home = tempfile::tempdir().unwrap();
    let mut original = crate::providers::builtin().remove(0);
    original.args.push("a b".into());
    let mut changed = original.clone();
    changed.args.pop();
    changed.args.extend(["a".into(), "b".into()]);
    assert_eq!(report(&original).command, report(&changed).command);
    let defs = std::slice::from_ref(&changed);
    let matrix = probe::with_report(None, report(&original), defs);
    let v = Versions::load(home.path(), defs, Some(matrix)).unwrap();
    assert_eq!(
        v.check_targets(&changed, Background),
        std::slice::from_ref(&changed)
    );
}

#[test]
fn npm_ranges_cannot_be_pinned_or_restored() {
    let def = at(&crate::providers::builtin().remove(0), "1.2");
    let mut v = Versions::default();
    v.record(&def, &def, report(&def), "today");
    assert!(!v.view(&def).can_pin);
    assert!(v.change(&def, Pin).is_err());
    assert!(v.change(&def, Rollback).is_err());
}

#[test]
fn missing_identity_and_changed_environment_require_a_new_probe() {
    let home = tempfile::tempdir().unwrap();
    let def = crate::providers::builtin().remove(0);
    let mut other = def.clone();
    other.env.insert("PROFILE".into(), "other".into());
    let mut legacy = report(&def);
    legacy.launch_id = None;
    for r in [legacy, report(&other)] {
        let defs = std::slice::from_ref(&def);
        let m = probe::with_report(None, r, defs);
        let v = Versions::load(home.path(), defs, Some(m)).unwrap();
        assert_eq!(
            v.check_targets(&def, Background),
            std::slice::from_ref(&def)
        );
    }
}

#[test]
fn migration_requires_an_exact_identity_and_survives_an_interrupted_update() {
    let home = tempfile::tempdir().unwrap();
    let old = crate::providers::builtin().remove(0);
    let new = at(&old, "9.9.9");
    let matrix = probe::with_report(None, report(&old), std::slice::from_ref(&old));
    let v = Versions::load(
        home.path(),
        std::slice::from_ref(&new),
        Some(matrix.clone()),
    )
    .unwrap();
    assert!(v.view(&new).active.is_none());
    let v = Versions::load(home.path(), std::slice::from_ref(&old), Some(matrix)).unwrap();
    assert_eq!(v.view(&old).state, VersionState::Current);
    let v = Versions::load(home.path(), std::slice::from_ref(&new), None).unwrap();
    assert_eq!(v.active_launch(&new), old);
    assert_eq!(
        v.check_targets(&new, Background),
        std::slice::from_ref(&new)
    );
}

#[test]
fn changed_configuration_and_missing_gate_never_inherit_approval() {
    let mut def = crate::providers::builtin().remove(1);
    let mut v = Versions::default();
    v.record(&def, &def, report(&def), "today");
    def.env.insert("PROFILE".into(), "another".into());
    assert!(v.snapshot(std::slice::from_ref(&def)).1.is_none());
    let mut failed = report(&def);
    failed.gate_mode = None;
    v.record(&def, &def, failed, "today");
    assert!(v.view(&def).active.is_none());
    assert!(!serde_json::to_string(&v).unwrap().contains("another"));
}
