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
#[test]
#[ignore = "builder startup study in disposable CI directories"]
fn compare_builder_launchers() {
    use super::super::snapshot as updated;
    use std::time::Instant;
    #[cfg(windows)]
    assert!(super::super::prepared::validation::windows_git().is_some());
    let home = repo();
    let source=home.path().join("project");
    let original = git(&source,&["rev-parse","HEAD"]).unwrap();
    let mut rows = vec![];
    for width in [1,3] {
        let paths: Vec<_>=(0..width).map(|i| {
            let path=home.path().join(format!("builder {width} {i}"));
            git(&source,&["worktree","add","--quiet","--detach",&path.to_string_lossy(),"HEAD"]).unwrap();
            path
        }).collect();
        for i in 0..23 {
            for k in [0,1] {
                let fast=(i+k)%2==0;
                let f=if fast {updated} else {previous};
                for (j,path) in paths.iter().enumerate() {
                    std::fs::write(path.join("README.md"),format!("copy {width} {i} {j} {k}\n")).unwrap();
                    std::fs::write(path.join(format!("file {i} {k}")), [0,1,2,0,3]).unwrap();
                }
                let start=Instant::now();
                let ids=std::thread::scope(|scope| {
                    let children: Vec<_>=paths.iter().map(|path|scope.spawn(move ||f(path,"the project as the builder got it").unwrap())).collect();
                    children.into_iter().map(|t| t.join().unwrap()).collect::<Vec<_>>()
                });
                let ms=start.elapsed().as_secs_f64()*1000.;
                for (j,(id,path)) in ids.iter().zip(&paths).enumerate(){
                    let content=git(path,&["show",&format!("{id}:README.md")]).unwrap();
                    assert_eq!(content,format!("copy {width} {i} {j} {k}\n"));
                    assert_eq!(git(path,&["rev-parse","HEAD","--symbolic-full-name","HEAD"]).unwrap().lines().collect::<Vec<_>>(),[id.as_str(),"HEAD"]);
                }
                rows.push(serde_json::json!({"width":width,"fast":fast,"round":i,"order":k,"ms":ms}));
            }
        }
    }
    assert_eq!(git(&source,&["rev-parse","HEAD"]).unwrap(),original);
    assert!(git(&source,&["status","--porcelain"]).unwrap().is_empty());
    let result=serde_json::json!({"samples":rows,"ref":std::env::var("GITHUB_SHA").unwrap(),"git":git(&source,&["--version"]).unwrap(),"cores":std::thread::available_parallelism().unwrap().get()});
    std::fs::write(std::env::var("OUTPUT_REPORT").unwrap(),result.to_string()).unwrap();
}
fn previous(path: &Path, message: &str) -> Result<String, String> {
    git(path, &["add", "-A"])?;
    let mut args: Vec<&str> = IDENTITY.to_vec();
    args.extend([
        "commit",
        "--quiet",
        "--allow-empty",
        "--no-verify",
        "-m",
        message,
    ]);
    git(path, &args)?;
    Ok(git(path, &["rev-parse", "HEAD"])?.trim().to_owned())
}
