use super::*;
use std::fs;

// Exercise the launcher through Git itself. A snapshot must still pick up local
// configuration, run commit hooks and read back the actual detached commit.
#[test]
fn builder_snapshot_honors_hooks_and_preserves_the_source() {
    let dir = repo();
    let source = dir.path().join("project");
    let original = git(&source, &["rev-parse", "HEAD"]).unwrap();
    let hooks = dir.path().join("local hooks");
    fs::create_dir(&hooks).unwrap();
    git(
        &source,
        &["config", "core.hooksPath", &hooks.to_string_lossy()],
    )
    .unwrap();
    let hook = hooks.join("prepare-commit-msg");
    fs::write(&hook, "#!/bin/sh\nprintf 'verified snapshot\\n' > \"$1\"\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    }
    fs::write(source.join("local file"), "input").unwrap();
    let pending = PendingBuilder::capture(&source).unwrap();
    let tree = pending
        .checkout(&source, &dir.path().join("builder one"))
        .unwrap();
    assert_eq!(
        git(&tree.path, &["rev-parse", "HEAD"]).unwrap().trim(),
        tree.base
    );
    assert_eq!(git(&tree.path, &["rev-parse", "HEAD^"]).unwrap(), original);
    assert_eq!(
        git(&tree.path, &["show", "HEAD:local file"]).unwrap(),
        "input"
    );
    assert_eq!(
        git(&tree.path, &["log", "-1", "--format=%s"])
            .unwrap()
            .trim(),
        "verified snapshot"
    );
    assert_eq!(
        git(&tree.path, &["rev-parse", "--abbrev-ref", "HEAD"])
            .unwrap()
            .trim(),
        "HEAD"
    );
    tree.remove(&source).unwrap();
    fs::write(&hook, "#!/bin/sh\nexit 7\n").unwrap();
    assert!(create(&source, &dir.path().join("builder two")).is_err());
    assert_eq!(git(&source, &["rev-parse", "HEAD"]).unwrap(), original);
    assert_eq!(
        git(&source, &["status", "--porcelain"]).unwrap().trim(),
        "?? \"local file\""
    );
}
