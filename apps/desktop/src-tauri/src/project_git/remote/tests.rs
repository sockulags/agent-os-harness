use super::*;

#[test]
fn routes_only_to_the_exact_configured_host() {
    for url in [
        "git@code.example.org:team/app.git",
        "https://user@CODE.example.org/team/app/",
        "ssh://git@code.example.org:22/team/app.git",
    ] {
        let id = identity(url, |host| host == "code.example.org").unwrap();
        assert_eq!(id, "code.example.org/team/app");
        assert_eq!(target(&id), ("code.example.org", "team/app"));
        assert!(identity(url, |_| false).is_err());
    }
    assert_eq!(target("team/app"), ("github.com", "team/app"));
    for bad in [
        "https://host/../app",
        "https://host/org/a/b",
        "git@-flag:x/y",
        "file:///tmp/app",
        "https://host/org/app?x",
    ] {
        assert!(identity(bad, |_| true).is_err());
    }
}

#[test]
fn branch_remote_wins_and_url_rewrites_follow_git() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path();
    let run = |args: &[&str]| git(path, args).unwrap();
    run(&["init", "-b", "topic"]);
    assert!(resolve(path).is_err());
    run(&["remote", "add", "company", "work:tools/app.git"]);
    run(&["config", "url.https://github.com/.insteadOf", "work:"]);
    assert_eq!(resolve(path).unwrap(), "tools/app");
    run(&["remote", "add", "fork", "git@github.com:someone/fork.git"]);
    assert!(resolve(path).is_err());
    run(&["remote", "add", "origin", "git@github.com:org/default.git"]);
    assert_eq!(resolve(path).unwrap(), "org/default");
    run(&["config", "branch.topic.remote", "company"]);
    assert_eq!(resolve(path).unwrap(), "tools/app");
    run(&["config", "branch.topic.remote", "missing"]);
    assert!(resolve(path).is_err());
    run(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-m",
        "fixture",
    ]);
    run(&["checkout", "--detach", "HEAD"]);
    assert_eq!(resolve(path).unwrap(), "org/default");
}
