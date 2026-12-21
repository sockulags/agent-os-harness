use super::*;
use harness_contracts::ThreadEvent;
#[tokio::test]
#[ignore]
async fn measure_admission_effects() {
    let (home, mut deps, _) = test_threads().await;
    deps.probe = Some(CapabilityMatrix {
        date: String::new(),
        os: String::new(),
        harness_version: String::new(),
        providers: vec![ready(&deps.providers[0])],
    });
    let threads = Threads::new(deps.clone(), deps.providers.clone(), Default::default());
    let threads = Arc::new(threads);
    let store = deps.store();
    let project = home.path().join("repo");
    assert!(
        std::process::Command::new("git")
            .args(["clone", "--quiet", "--local", "--no-hardlinks"])
            .arg(std::env::var_os("STUDY_FIXTURE").unwrap())
            .arg(&project)
            .status()
            .unwrap()
            .success()
    );
    for n in 0..256 {
        let path = home.path().join(format!("unrelated-{n}"));
        std::fs::create_dir(&path).unwrap();
        store
            .create("old", "fake", Some(&path.display().to_string()))
            .unwrap();
    }
    let mut holder = store
        .create("current", "fake", Some(&project.display().to_string()))
        .unwrap();
    holder
        .append(ThreadEvent::Card {
            id: "q".into(),
            plan_revision: None,
            question: "Which layout?".into(),
            options: vec!["A".into(), "B".into()],
            recommended: None,
            steps: vec![],
        })
        .unwrap();
    for i in 0..23 {
        let start = Instant::now();
        let paths = threads.held_directories(&project, &threads.deps()).unwrap();
        let elapsed = start.elapsed().as_secs_f64() * 1000.;
        assert_eq!(paths, vec![project.clone()]);
        println!("OWNER {i} {elapsed}");
    }
    let count = || {
        std::fs::read_dir(home.path().join("thread-worktrees"))
            .map(|list| {
                list.filter(|p| p.as_ref().unwrap().path().join("README.md").is_file())
                    .count()
            })
            .unwrap_or(0)
    };
    std::fs::create_dir_all(project.join(".harness")).unwrap();
    std::fs::write(
        project.join(".harness/settings.json"),
        r#"{"gate":{"confirmPatterns":["["]}}"#,
    )
    .unwrap();
    for i in 0..6 {
        let start = Instant::now();
        let msg = threads
            .prepare_start(
                "fake".into(),
                Some(project.clone()),
                "hello".into(),
                Default::default(),
            )
            .await
            .err()
            .unwrap();
        let elapsed = start.elapsed().as_secs_f64() * 1000.;
        assert!(msg.contains("bad pattern"), "{msg}");
        assert!(threads.preparing.lock().unwrap().is_empty());
        println!("REFUSED {i} {elapsed} {}", count());
    }
    println!("META {}", store.list().unwrap().len());
}
