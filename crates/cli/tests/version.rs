use std::process::Command;

#[test]
fn version_prints_the_workspace_version() {
    let out = Command::new(env!("CARGO_BIN_EXE_harness"))
        .arg("--version")
        .output()
        .expect("harness runs");
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        format!("harness {}", env!("CARGO_PKG_VERSION"))
    );
}

#[test]
fn missing_or_unknown_arguments_exit_with_usage() {
    for arg in [None, Some("--unknown")] {
        let out = Command::new(env!("CARGO_BIN_EXE_harness"))
            .args(arg)
            .output()
            .expect("harness runs");
        assert_eq!(out.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&out.stderr).contains("usage"));
    }
}
