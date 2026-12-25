//! Harness's settings, threads and installed tools decide what an agent may do, so a change to
//! them waits for the user at every trust level.
use super::*;

/// Folders in the Harness home where agents do ordinary work.
const WORK: [&str; 6] = [
    "checks",
    "media",
    "project-files",
    "scratch",
    "thread-worktrees",
    "worktrees",
];

impl RunGate {
    pub(super) fn own_file(&self, paths: &[PathBuf]) -> Option<PathBuf> {
        if self.config.home.as_os_str().is_empty() {
            return None;
        }
        let home = real(&self.config.home);
        paths
            .iter()
            .map(|path| real(&self.project.join(path)))
            .find(|target| {
                !target.starts_with(&self.project)
                    && target
                        .strip_prefix(&home)
                        .is_ok_and(|inside| !WORK.iter().any(|folder| inside.starts_with(folder)))
            })
    }
}

#[tokio::test]
async fn harness_files_wait_for_the_user_even_at_full_trust() {
    struct No(Mutex<Vec<String>>);
    impl Asker for No {
        fn ask(&self, question: String, _options: Vec<String>) -> AskFuture {
            self.0.lock().unwrap().push(question);
            Box::pin(async { "Refuse".into() })
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("project");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&project).unwrap();
    let asker = Arc::new(No(Mutex::default()));
    let gate = RunGate::open(RunConfig {
        project: project.clone(),
        work_skill: PathBuf::new(),
        settings: GateSettings::default(),
        trust: Trust::Full,
        home: home.clone(),
    })
    .unwrap();
    let hub = RunHub::new(gate, Arc::new(|_| {}), asker.clone());
    let write = |path: PathBuf| hub.0.clone().change_with_trust(&[path], "write".into());
    for path in [
        home.join("settings.json"),
        project.join("../home/providers.json"),
        home.join("media/../settings.json"),
    ] {
        assert!(matches!(write(path).await, GateDecision::Refuse { .. }));
    }
    assert_eq!(asker.0.lock().unwrap().len(), 3);
    for path in [
        project.join("src/main.rs"),
        home.join("media/t1/shot.png"),
        dir.path().join("elsewhere.txt"),
    ] {
        assert_eq!(write(path).await, GateDecision::Allow);
    }
    assert_eq!(asker.0.lock().unwrap().len(), 3);
}
