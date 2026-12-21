use super::*;
use harness_contracts::ThreadsSettings;

fn enabled() -> ThreadsSettings {
    ThreadsSettings {
        prepare_checkout: true,
        ..Default::default()
    }
}

#[test]
fn prepared_stamp_matches_the_normal_gate_and_tracks_head_and_policy() {
    let repo = repo();
    let project = repo.path().join("project");
    let home = tempfile::tempdir().unwrap();
    let make = || PreparedCheckout::prepare(&project, home.path(), &enabled()).unwrap();
    assert!(PreparedCheckout::prepare(&project, home.path(), &Default::default()).is_none());
    assert!(PreparedCheckout::prepare(&project.join("src"), home.path(), &enabled()).is_none());
    let pending = make();
    let checked = pending.check().unwrap();
    assert_eq!(
        crate::run_gate::tree_stamp(&checked.path),
        Some(checked.stamp)
    );
    std::fs::create_dir(project.join(".harness")).unwrap();
    std::fs::write(
        project.join(".harness/settings.json"),
        r#"{"roles":{"allowedProviders":["first"]}}"#,
    )
    .unwrap();
    assert!(pending.check().is_none());
    pending.discard();
    assert!(!checked.path.exists());
    let pending = make();
    let checked = pending.check().unwrap();
    assert_eq!(
        crate::settings::for_prepared(&Default::default(), &checked)
            .unwrap()
            .roles
            .allowed_providers
            .unwrap(),
        ["first"]
    );
    let mut args = IDENTITY.to_vec();
    args.extend(["commit", "--allow-empty", "-q", "-m", "advance"]);
    git(&project, &args).unwrap();
    assert!(pending.check().is_none());
    pending.discard();
    assert!(!checked.path.exists());
}

#[test]
fn interrupted_refresh_still_checks_for_new_files_before_claim_or_discard() {
    let repo = repo();
    let project = repo.path().join("project");
    let home = tempfile::tempdir().unwrap();
    let settings = harness_contracts::Settings {
        threads: enabled(),
        ..Default::default()
    };
    let mut signalled = false;
    let pending = PreparedCheckout::prepare_draft(&project, home.path(), &settings, |_| {
        signalled = true;
        true
    })
    .unwrap();
    assert!(signalled);
    let path = pending.path().join("notes");
    std::fs::write(&path, "keep").unwrap();
    assert!(pending.check().is_none());
    pending.discard();
    assert_eq!(std::fs::read_to_string(path).unwrap(), "keep");
}

#[test]
fn changed_or_hidden_files_prevent_reuse_and_cleanup() {
    let repo = repo();
    let project = repo.path().join("project");
    let home = tempfile::tempdir().unwrap();
    let make = || PreparedCheckout::prepare(&project, home.path(), &enabled()).unwrap();
    let pending = make();
    let path = pending.path().join("README.md");
    git(
        pending.path(),
        &["update-index", "--assume-unchanged", "README.md"],
    )
    .unwrap();
    std::fs::write(&path, "keep my edits").unwrap();
    assert!(pending.check().is_none());
    pending.discard();
    assert_eq!(std::fs::read_to_string(path).unwrap(), "keep my edits");
    let pending = make();
    std::fs::write(project.join(".git/info/exclude"), "local-only\n").unwrap();
    let path = pending.path().join("local-only");
    std::fs::write(&path, "keep me").unwrap();
    assert!(pending.check().is_none());
    pending.discard();
    assert_eq!(std::fs::read_to_string(path).unwrap(), "keep me");
}

#[test]
fn fresh_thread_baseline_requires_a_detached_root_without_a_checkout_hook() {
    let repo = repo();
    let project = repo.path().join("project");
    let home = tempfile::tempdir().unwrap();
    assert!(CheckedCheckout::fresh_baseline(&project).is_none());
    let path = thread_directory(&project, &[&project], home.path(), true).unwrap();
    let checked = CheckedCheckout::fresh_baseline(&path).unwrap();
    assert_eq!(checked.source, origin_project(&path));
    assert_eq!(checked.path, path);
    assert_eq!(crate::run_gate::tree_stamp(&path), Some(checked.stamp));
    assert_eq!(
        checked.commit,
        git(&path, &["rev-parse", "HEAD"]).unwrap().trim()
    );
    assert!(CheckedCheckout::fresh_baseline(&path.join("src")).is_none());
    git(&path, &["switch", "-q", "-c", "attached"]).unwrap();
    assert!(CheckedCheckout::fresh_baseline(&path).is_none());
    git(&path, &["switch", "-q", "--detach"]).unwrap();
    git(&path, &["config", "core.hooksPath", "custom-hooks"]).unwrap();
    std::fs::create_dir(path.join("custom-hooks")).unwrap();
    std::fs::write(path.join("custom-hooks/post-checkout"), "custom hook").unwrap();
    assert!(CheckedCheckout::fresh_baseline(&path).is_none());
}

#[test]
fn validate_current_project_confirmation_rules_before_writing_a_copy() {
    let repo = repo();
    let project = repo.path().join("project");
    let home = tempfile::tempdir().unwrap();
    let mut gate = harness_contracts::GateSettings::default();
    let launch = |rules: &harness_contracts::GateSettings| {
        thread_directory_for_session(
            &project,
            &[&project],
            home.path(),
            true,
            Some(("fake", rules)),
            Default::default,
        )
    };
    let local = project.join(".harness/settings.json");
    std::fs::create_dir_all(local.parent().unwrap()).unwrap();
    std::fs::write(
        &local,
        r#"{"gate":{"confirmPatterns":["["]},"roles":{"allowedProviders":["fake"]}}"#,
    )
    .unwrap();
    assert!(launch(&gate).unwrap_err().contains("bad pattern"));
    std::fs::remove_file(&local).unwrap();
    gate.confirm_patterns = vec!["[".into()];
    assert!(launch(&gate).unwrap_err().contains("bad pattern"));
    assert!(!project.join(".git/worktrees").exists());
    assert_eq!(
        std::fs::read_dir(home.path().join("thread-worktrees"))
            .unwrap()
            .count(),
        0
    );
    std::fs::write(&local, r#"{"gate":{"confirmPatterns":["ok"]}}"#).unwrap();
    let copy = launch(&gate).unwrap();
    assert_eq!(
        git(&copy, &["rev-parse", "HEAD"]).unwrap(),
        git(&project, &["rev-parse", "HEAD"]).unwrap()
    );
    assert_ne!(copy, project);
}

#[test]
fn delayed_builder_keeps_the_queued_commit_and_never_borrows_later_edits() {
    let repo = repo();
    let project = repo.path().join("project");
    let save = PendingBuilder::capture(&project).unwrap();
    let original = git(&project, &["rev-parse", "HEAD"]).unwrap();
    let readme = project.join("README.md");
    std::fs::write(&readme, "new").unwrap();
    assert!(PendingBuilder::capture(&project).is_none());
    git(&project, &["add", "README.md"]).unwrap();
    assert!(PendingBuilder::capture(&project).is_none());
    let mut args = IDENTITY.to_vec();
    args.extend(["commit", "-q", "-m", "move"]);
    git(&project, &args).unwrap();
    std::fs::write(project.join("src/surprise"), "late").unwrap();
    assert!(PendingBuilder::capture(&project).is_none());
    let tree = save
        .checkout(&project, &repo.path().join("queued"))
        .unwrap();
    assert_eq!(git(&tree.path, &["rev-parse", "HEAD^"]).unwrap(), original);
    assert_eq!(
        std::fs::read_to_string(tree.path.join("README.md")).unwrap(),
        "readme\n"
    );
    assert!(!tree.path.join("src/surprise").exists());
    std::fs::write(tree.path.join("README.md"), "builder").unwrap();
    assert!(tree.accept(&project).is_err());
    assert_eq!(std::fs::read_to_string(readme).unwrap(), "new");
    tree.remove(&project).unwrap();
}
