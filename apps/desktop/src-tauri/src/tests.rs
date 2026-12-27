use super::*;

#[test]
fn web_links_preserve_pr_targets_and_reject_local_commands() {
    let link = "https://github.com/example/app/pull/110?x=1&y=two#discussion";
    assert_eq!(web_link(link).unwrap().as_str(), link);
    for bad in [
        "file:///tmp/test",
        "javascript:void(0)",
        "shell:AppsFolder",
        "https://name@host/",
        "/local",
    ] {
        assert!(web_link(bad).is_err());
    }
}

#[test]
fn a_missing_matrix_is_none_and_a_broken_one_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("latest.json");
    assert_eq!(read_matrix(&path), Ok(None));
    std::fs::write(&path, "{\"date\": 1}").unwrap();
    assert!(
        read_matrix(&path)
            .unwrap_err()
            .contains("not a probe matrix")
    );
    std::fs::write(
        &path,
        r#"{"date":"2026-12-07","os":"windows","harnessVersion":"0.0.1","providers":[]}"#,
    )
    .unwrap();
    assert_eq!(read_matrix(&path).unwrap().unwrap().date, "2026-12-07");
}

#[test]
fn reads_the_headless_modes() {
    let args = |list: &[&str]| list.iter().map(|arg| (*arg).to_owned()).collect::<Vec<_>>();
    assert_eq!(mode(&args(&[])), Mode::Window);
    assert_eq!(mode(&args(&["--update-now"])), Mode::UpdateNow);
    assert_eq!(
        mode(&args(&["--self-check", "out.txt"])),
        Mode::SelfCheck(PathBuf::from("out.txt"))
    );
}
