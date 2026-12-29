use std::sync::Mutex;

use super::*;

mod decisions;
mod handoffs;

#[derive(Default)]
struct App {
    start_id: String,
    offline: bool,
    started: Mutex<Vec<Start>>,
    sent: Mutex<Vec<(String, String)>>,
    schedules: Mutex<Vec<ScheduledThread>>,
}

impl Host for App {
    fn start(&self, start: Start) -> Answer<String> {
        self.started.lock().unwrap().push(start);
        let id = self.start_id.clone();
        Box::pin(async move { Ok(id) })
    }
    fn send(&self, _chat: String, thread: String, message: String) -> Answer<()> {
        if self.offline {
            return Box::pin(async { Err("Offline".into()) });
        }
        self.sent.lock().unwrap().push((thread, message));
        Box::pin(async { Ok(()) })
    }
    fn status(&self, threads: &[String]) -> Vec<(String, ThreadStatus)> {
        threads
            .iter()
            .map(|id| (id.clone(), ThreadStatus::Running))
            .collect()
    }
    fn schedules(&self, project: &str) -> Vec<ScheduledThread> {
        let mut all = self.schedules.lock().unwrap().clone();
        all.retain(|row| row.in_project.as_deref() == Some(project));
        all
    }
    fn schedule(
        &self,
        project: &str,
        change: schedules::Change,
    ) -> Result<ScheduledThread, String> {
        let mut all = self.schedules.lock().unwrap();
        let now = crate::automations::local_now();
        schedules::apply(&mut all, project, change, "s1".into(), now)
    }
    fn changed(&self) {}
}

struct Scene {
    home: tempfile::TempDir,
    app: App,
    project: String,
    chat: String,
}

impl Scene {
    fn new() -> Self {
        let home = tempfile::tempdir().unwrap();
        let (project, chat) = project(home.path(), "Shop");
        Self {
            home,
            app: App {
                start_id: "t-new".into(),
                ..Default::default()
            },
            project,
            chat,
        }
    }

    async fn call(&self, thread: &str, tool: &str, arguments: Value) -> Result<String, String> {
        run(&self.app, self.home.path(), thread, tool, &arguments).await
    }
}

fn thread(home: &Path, title: &str, project: &str, chat: bool) -> String {
    let store = ThreadStore::new(home.join("threads"));
    let id = store.create(title, "fake", None).unwrap().meta().id.clone();
    store
        .update_meta(&id, |meta| {
            meta.member = Some(ProjectMember {
                project: project.into(),
                chat,
            })
        })
        .unwrap();
    id
}

fn project(home: &Path, name: &str) -> (String, String) {
    let chat = thread(home, name, "", true);
    let project = super::super::create(home, name, "", &chat).unwrap().id;
    ThreadStore::new(home.join("threads"))
        .update_meta(&chat, |meta| {
            meta.member.as_mut().unwrap().project = project.clone()
        })
        .unwrap();
    (project, chat)
}

fn git_folder(path: &Path) {
    std::fs::create_dir_all(path).unwrap();
    let done = std::process::Command::new("git")
        .args(["init", "-q"])
        .current_dir(path)
        .status()
        .unwrap();
    assert!(done.success());
}

#[tokio::test]
async fn the_chat_adds_a_repository_and_starts_a_thread_there() {
    let scene = Scene::new();
    let folder = scene.home.path().join("code/api");
    git_folder(&folder);
    let start = json!({"repository": "API", "title": "Add search", "brief": "Do it"});
    let early = scene.call(&scene.chat, "start_thread", start.clone()).await;
    assert!(early.unwrap_err().contains("add_repository"));

    let path = json!({"path": folder});
    let added = scene
        .call(&scene.chat, "add_repository", path.clone())
        .await;
    assert!(added.unwrap().starts_with("Added api"));
    let again = scene.call(&scene.chat, "add_repository", path).await;
    assert!(again.unwrap().contains("already"));
    assert!(get(scene.home.path(), &scene.project).unwrap().repositories[0].by_agent);

    let started = scene.call(&scene.chat, "start_thread", start).await;
    assert!(started.unwrap().contains("t-new"));
    let asked = scene.app.started.lock().unwrap().remove(0);
    assert_eq!((asked.project, asked.chat), (scene.project, scene.chat));
    assert!(asked.folder.ends_with("api"));
    assert_eq!(asked.title, "Add search");
    assert!(asked.brief.starts_with(FROM_CHAT) && asked.brief.ends_with("\n\nDo it"));
}

#[tokio::test]
async fn nothing_reaches_a_thread_outside_the_project() {
    let scene = Scene::new();
    let (other, other_chat) = project(scene.home.path(), "Other");
    let theirs = thread(scene.home.path(), "Theirs", &other, false);
    let ours = thread(scene.home.path(), "Ours", &scene.project, false);
    for id in [&theirs, &other_chat, &scene.chat] {
        for tool in ["read_project_thread", "message_thread"] {
            let asked = json!({"thread": id, "message": "Hi"});
            assert!(scene.call(&scene.chat, tool, asked).await.is_err());
        }
    }
    let asked = json!({"thread": ours, "message": "Hi"});
    scene
        .call(&scene.chat, "message_thread", asked)
        .await
        .unwrap();
    let sent = std::mem::take(&mut *scene.app.sent.lock().unwrap());
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].0, ours);
    assert!(sent[0].1.contains("not the user") && sent[0].1.ends_with("Hi"));
    let plan = crate::projects::files::make(scene.home.path(), &scene.project).unwrap();
    std::fs::write(plan.join("plan.md"), "x").unwrap();
    let seen = scene
        .call(&scene.chat, "project_overview", json!({}))
        .await
        .unwrap();
    assert!(seen.contains("\"Ours\"") && seen.contains("running"));
    assert!(!seen.contains("Theirs"));
    assert!(seen.contains(&plan.join("plan.md").display().to_string()));
}

#[tokio::test]
async fn a_thread_shares_memory_but_cannot_lead() {
    let scene = Scene::new();
    let ours = thread(scene.home.path(), "Ours", &scene.project, false);
    let write = json!({"text": "Use pnpm"});
    scene
        .call(&ours, "write_project_memory", write)
        .await
        .unwrap();
    assert_eq!(
        get(scene.home.path(), &scene.project).unwrap().memory,
        ["Use pnpm"]
    );
    let known = get(scene.home.path(), &scene.project).unwrap();
    assert!(known.saved_by_agent.contains_key("Use pnpm"));
    for tool in CHAT {
        let refused = scene.call(&ours, tool, json!({})).await.unwrap_err();
        assert!(refused.contains("Only the project's chat"));
    }
    assert_eq!(schemas(false).len(), EVERYONE.len() + 2);
    assert!(schemas(false).iter().any(|schema| schema["name"] == VERIFY));
    assert_eq!(schemas(true).len(), EVERYONE.len() + CHAT.len());
    for schema in schemas(true) {
        assert!(is_ours(schema["name"].as_str().unwrap()));
    }
}

#[tokio::test]
async fn a_line_that_moved_is_still_the_one_that_changes() {
    let scene = Scene::new();
    let ours = thread(scene.home.path(), "Ours", &scene.project, false);
    let write = |id, arguments| scene.call(id, "write_project_memory", arguments);
    for line in ["Due on Friday", "Port is 3000", "Ask before deploying"] {
        write(&scene.chat, json!({"text": line})).await.unwrap();
    }
    write(
        &scene.chat,
        json!({"replaces": "Due on Friday", "text": ""}),
    )
    .await
    .unwrap();
    write(
        &ours,
        json!({"replaces": "Port is 3000", "text": "Port is 4000"}),
    )
    .await
    .unwrap();
    write(&ours, json!({"replaces": "", "text": "Use pnpm"}))
        .await
        .unwrap();
    assert_eq!(
        get(scene.home.path(), &scene.project).unwrap().memory,
        ["Port is 4000", "Ask before deploying", "Use pnpm"]
    );
    let late = json!({"replaces": "Port is 3000", "text": "Port is 5000"});
    assert!(write(&scene.chat, late).await.is_err());
}

#[tokio::test]
async fn the_chat_keeps_schedules_and_the_list_of_repositories() {
    let scene = Scene::new();
    let folder = scene.home.path().join("api");
    git_folder(&folder);
    let call = |tool, arguments| scene.call(&scene.chat, tool, arguments);
    call("add_repository", json!({"path": folder}))
        .await
        .unwrap();
    let new = json!({"message": "Look at the pull requests", "time": "08:00", "days": [1, 5]});
    let saved = call("write_project_schedule", new).await.unwrap();
    assert!(
        saved.contains("at 08:00 on Mon Fri, on, made by you"),
        "{saved}"
    );
    let seen = call("project_overview", json!({})).await.unwrap();
    assert!(seen.contains("s1 \"Look at the pull requests\""));
    let gone = json!({"schedule": "s1"});
    call("remove_project_schedule", gone.clone()).await.unwrap();
    assert!(call("remove_project_schedule", gone).await.is_err());
    let name = json!({"repository": "API"});
    call("remove_repository", name.clone()).await.unwrap();
    assert!(call("remove_repository", name).await.is_err());
    assert!(folder.is_dir());
}

#[test]
fn a_long_thread_shows_its_newest_messages() {
    let messages: Vec<_> = (1..=40).map(|number| (number, "x".repeat(1_000))).collect();
    let text = latest(&messages);
    assert!(text.contains("#40 ") && !text.contains("#1 "));
    let long = latest(&[(1, format!("{}end", "x".repeat(20_000)))]);
    assert!(long.ends_with("end") && long.chars().count() < READ_CHARS + 200);
}
