use super::*;
use std::fs;

fn settings() -> harness_contracts::Settings {
    harness_contracts::Settings {
        threads: enabled(),
        ..Default::default()
    }
}

fn save(project: &Path) {
    git(project, &["add", "-A"]).unwrap();
    let mut args = IDENTITY.to_vec();
    args.extend(["commit", "-qm", "next"]);
    git(project, &args).unwrap();
}

#[test]
fn a_new_commit_updates_only_a_private_unpublished_checkout() {
    let source = repo();
    let project = source.path().join("project");
    let home = tempfile::tempdir().unwrap();
    fs::write(project.join("binary.dat"), vec![17; 512 * 1024]).unwrap();
    save(&project);
    let mut copy = PreparedCheckout::prepare(&project, home.path(), &enabled()).unwrap();
    let peer = PreparedCheckout::prepare(&project, home.path(), &enabled()).unwrap();
    let old = copy.path().to_owned();
    let original = old.join("binary.dat");
    let stamp = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1700000000);
    fs::File::options()
        .write(true)
        .open(&original)
        .unwrap()
        .set_modified(stamp)
        .unwrap();
    assert!(
        copy.for_send(&settings(), "first", || panic!("HEAD unchanged"))
            .is_some()
    );
    fs::write(project.join("README.md"), "updated").unwrap();
    fs::remove_file(project.join("src/lib.rs")).unwrap();
    fs::write(project.join("extra"), "extra").unwrap();
    save(&project);
    fs::write(project.join("README.md"), "local only").unwrap();
    assert!(copy.check().is_none());
    let checked = copy.for_send(&settings(), "first", || true).unwrap();
    assert_eq!(checked.path, old);
    assert_eq!(
        checked.commit,
        git(&project, &["rev-parse", "HEAD"]).unwrap().trim()
    );
    assert_eq!(crate::run_gate::tree_stamp(&old), Some(checked.stamp));
    assert_eq!(fs::metadata(&original).unwrap().modified().unwrap(), stamp);
    assert_eq!(
        fs::read_to_string(old.join("README.md")).unwrap(),
        "updated"
    );
    assert_eq!(fs::read_to_string(old.join("extra")).unwrap(), "extra");
    assert!(!old.join("src/lib.rs").exists());
    fs::write(&original, "independent").unwrap();
    for dir in [project.as_path(), peer.path()] {
        assert_eq!(
            fs::read(dir.join("binary.dat")).unwrap(),
            vec![17; 512 * 1024]
        );
    }
    assert_eq!(
        fs::read_to_string(peer.path().join("README.md")).unwrap(),
        "readme\n"
    );
    assert_eq!(
        fs::read_to_string(project.join("README.md")).unwrap(),
        "local only"
    );
    copy.discard();
    assert!(original.exists());
    peer.discard();
}

#[test]
fn edits_policy_hooks_attributes_and_unavailable_providers_suppress_the_switch() {
    let source = repo();
    let project = source.path().join("project");
    let home = tempfile::tempdir().unwrap();
    let make = || PreparedCheckout::prepare(&project, home.path(), &enabled()).unwrap();
    let mut copy = make();
    let mut edited = make();
    fs::write(edited.path().join("README.md"), "mine").unwrap();
    fs::write(project.join("README.md"), "new").unwrap();
    save(&project);
    let previous = git(copy.path(), &["rev-parse", "HEAD"]).unwrap();
    assert!(edited.for_send(&settings(), "first", || true).is_none());
    assert_eq!(
        fs::read_to_string(edited.path().join("README.md")).unwrap(),
        "mine"
    );
    assert!(copy.for_send(&settings(), "first", || false).is_none());
    assert!(
        copy.for_send(&Default::default(), "first", || true)
            .is_none()
    );
    let mut denied = settings();
    denied.roles.allowed_providers = Some(vec!["other".into()]);
    assert!(copy.for_send(&denied, "first", || true).is_none());
    let local = project.join(".harness/settings.json");
    fs::create_dir(project.join(".harness")).unwrap();
    fs::write(&local, r#"{"roles":{"allowedProviders":["first"]}}"#).unwrap();
    assert!(copy.for_send(&settings(), "first", || true).is_none());
    fs::remove_file(local).unwrap();
    let hook = project.join(".git/hooks/post-checkout");
    fs::create_dir_all(hook.parent().unwrap()).unwrap();
    fs::write(&hook, "must never run").unwrap();
    assert!(copy.for_send(&settings(), "first", || true).is_none());
    fs::remove_file(hook).unwrap();
    assert_eq!(git(copy.path(), &["rev-parse", "HEAD"]).unwrap(), previous);
    fs::write(project.join("src/.gitattributes"), "*.rs -text\n").unwrap();
    save(&project);
    assert!(copy.for_send(&settings(), "first", || true).is_none());
    assert_eq!(git(copy.path(), &["rev-parse", "HEAD"]).unwrap(), previous);
    copy.discard();
}

#[test]
fn rewriting_the_source_keeps_a_draft_that_still_references_its_old_tip() {
    let source = repo();
    let project = source.path().join("project");
    let home = tempfile::tempdir().unwrap();
    fs::write(project.join("extra"), "private tip").unwrap();
    save(&project);
    let mut copy = PreparedCheckout::prepare(&project, home.path(), &enabled()).unwrap();
    let old = copy.path().to_owned();
    git(&project, &["checkout", "--detach", "-q", "HEAD^"]).unwrap();
    let branch = git(
        &project,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    )
    .unwrap();
    git(&project, &["branch", "-D", branch.trim()]).unwrap();
    assert!(copy.for_send(&settings(), "first", || true).is_none());
    copy.discard();
    assert_eq!(
        fs::read_to_string(old.join("extra")).unwrap(),
        "private tip"
    );
}
