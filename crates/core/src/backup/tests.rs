use std::io::Write;
use std::path::{Path, PathBuf};

use harness_contracts::{
    Automations, ImportChoices, ImportDone, MediaFile, SkillChange, ThreadChoice, ThreadEvent,
    Trust,
};
use serde_json::json;
use zip::write::SimpleFileOptions;

use super::*;
use crate::ledger::ThreadStore;

mod merge;
mod refuse;

const ALL: ImportChoices = ImportChoices {
    settings: true,
    guarded: true,
    preferences: true,
    schedules: true,
    skills: true,
};

struct Desk {
    dir: tempfile::TempDir,
}

impl Desk {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        for name in ["home", "project", "backups"] {
            std::fs::create_dir(dir.path().join(name)).unwrap();
        }
        Self { dir }
    }

    fn at(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    fn home(&self) -> PathBuf {
        self.at("home")
    }

    fn write(&self, name: &str, text: impl AsRef<[u8]>) {
        let path = self.home().join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn read(&self, name: &str) -> String {
        std::fs::read_to_string(self.home().join(name)).unwrap()
    }

    fn store(&self) -> ThreadStore {
        ThreadStore::new(self.home().join("threads"))
    }

    fn thread(&self, title: &str, events: Vec<ThreadEvent>) -> String {
        let project = self.at("project").display().to_string();
        let mut thread = self.store().create(title, "fake", Some(&project)).unwrap();
        for event in events {
            thread.append(event).unwrap();
        }
        thread.meta().id.clone()
    }

    fn file(&self) -> PathBuf {
        self.at("backups").join("a.zip")
    }

    fn export(&self) -> PathBuf {
        let saved = export(&self.home(), &self.file()).unwrap();
        assert_eq!(saved.skipped, Vec::<String>::new());
        self.file()
    }

    fn import(&self, file: &Path, choices: ImportChoices) -> ImportDone {
        let (staged, _) = open(&self.home(), file).unwrap();
        apply(&self.home(), staged, choices, |edit| self.save(edit)).unwrap()
    }

    fn save(&self, edit: &mut dyn FnMut(&mut Automations)) -> Result<(), String> {
        let mut all = crate::automations::load(&self.home())?;
        edit(&mut all);
        crate::automations::save(&self.home(), &all)
    }

    /// Everything a user can lose: each file below the home and its bytes.
    fn files(&self) -> BTreeMap<PathBuf, Vec<u8>> {
        fn walk(folder: &Path, all: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for (name, path) in children(folder) {
                if path.is_dir() {
                    walk(&path, all);
                } else if name != "backup" {
                    all.insert(path.clone(), std::fs::read(&path).unwrap());
                }
            }
        }
        let mut all = BTreeMap::new();
        walk(&self.home(), &mut all);
        all
    }
}

fn said(text: &str, file: Option<&Path>) -> ThreadEvent {
    serde_json::from_value(json!({
        "type": "userMessage",
        "text": text,
        "attachments": file.map(|path| json!({"path": path, "kind": "image", "bytes": 3}))
            .into_iter().collect::<Vec<_>>(),
    }))
    .unwrap()
}

fn schedule(id: &str, message: &str) -> serde_json::Value {
    json!({"id": id, "enabled": true, "provider": "fake", "project": null, "message": message,
        "choice": {"trust": "full"}, "time": "08:00", "days": [1], "handled": "2026-12-01",
        "lastRun": null})
}

/// A home with one of everything, and things that must never leave it.
fn full() -> (Desk, String) {
    let desk = Desk::new();
    // Joined part by part, as `media::save` does, so Windows gets one kind of separator.
    let image = desk.home().join("media").join("1766-0").join("bild.png");
    desk.write("media/1766-0/bild.png", [1, 2, 3]);
    let id = desk.thread("First", vec![said("look", Some(&image))]);
    desk.store()
        .update_meta(&id, |meta| {
            meta.session_id = Some("session".into());
            meta.trust = Trust::Full;
        })
        .unwrap();
    let waiting = json!({"revision": 1, "claimed": [], "pending": [
        {"text": "later", "attachments": [{"path": image, "kind": "image", "bytes": 3}]}]});
    desk.write(&format!("threads/{id}/waiting.json"), waiting.to_string());
    desk.write(&format!("threads/{id}/run.json"), "{}");
    desk.write(
        "settings.json",
        json!({
            "workers": {"maxParallel": 7},
            "gate": {"permissions": {"delete": "deny"}},
            "projectServers": [{"project": "/x", "servers": []}],
        })
        .to_string(),
    );
    desk.write("theme.json", r##"{"accent": "#ff0000"}"##);
    desk.write("preferences.md", "Write short sentences.");
    desk.write(
        "automations.json",
        json!({"schedules": [schedule("s1", "Check the mail")], "watches": []}).to_string(),
    );
    desk.write(
        "skills/mine/SKILL.md",
        "---\nname: mine\ndescription: Mine\n---\nDo it.",
    );
    desk.write("skills/mine/scripts/run.txt", "x");
    let skills = crate::skills::Catalog::new(&desk.home(), None, "fake");
    let id_off = skills
        .list()
        .unwrap()
        .into_iter()
        .find(|skill| skill.name == "mine")
        .unwrap()
        .id;
    let change: SkillChange =
        serde_json::from_value(json!({"action": "enable", "id": id_off, "enabled": false}))
            .unwrap();
    skills.change(change).unwrap();
    desk.write(
        "project-memory/abc/decisions.json",
        r#"{"revision":1,"entries":[]}"#,
    );
    let mut project = crate::projects::create(&desk.home(), "Shop", "The shop", &id).unwrap();
    let repository = |name: &str, path: &str| harness_contracts::ProjectRepository {
        name: name.into(),
        path: path.into(),
        github: None,
        by_agent: true,
    };
    project.repositories = vec![
        repository("shop", "/code/shop"),
        repository("far", r"\\evil\share"),
    ];
    desk.write(&format!("project-files/{}/plan.txt", project.id), "plan");
    project.memory = vec!["Prices are in SEK".into()];
    let mut gone = project.clone();
    (gone.id, gone.chat) = ("gone".into(), "gone".into());
    desk.write(
        "projects.json",
        serde_json::to_vec(&vec![project, gone]).unwrap(),
    );
    for (secret, text) in [
        ("remote.json", "PRIVATE"),
        ("providers.json", "PRIVATE"),
        ("logs/harness.log", "PRIVATE"),
        ("probe/versions.json", "PRIVATE"),
        ("adapters/a/x.js", "PRIVATE"),
        ("settings-log.jsonl", "PRIVATE"),
        ("settings.last-good.json", "PRIVATE"),
        ("thread-worktrees/a/x", "PRIVATE"),
        ("checks/x.txt", "PRIVATE"),
        ("project-memory/abc/lock", "PRIVATE"),
        ("token-use/2026-12-20.jsonl", "PRIVATE"),
        ("something-new/x", "PRIVATE"),
    ] {
        desk.write(secret, text);
    }
    (desk, id)
}

fn names(file: &Path) -> Vec<String> {
    let archive = zip::ZipArchive::new(File::open(file).unwrap()).unwrap();
    let mut names: Vec<_> = archive
        .file_names()
        .map(|name| name.unwrap().into_owned())
        .collect();
    names.sort();
    names
}

/// An archive with exactly these files and a description that fits them.
fn archive(desk: &Desk, files: &[(&str, &[u8])]) -> PathBuf {
    let manifest = Manifest {
        format: FORMAT,
        harness_version: harness_contracts::VERSION.into(),
        created_at: crate::clock::now_utc(),
        home: "/other/home".into(),
        files: files.len() as u64,
        bytes: files.iter().map(|(_, bytes)| bytes.len() as u64).sum(),
        origins: BTreeMap::new(),
        skills_off: Vec::new(),
    };
    let manifest = serde_json::to_vec(&manifest).unwrap();
    let mut all = vec![(MANIFEST, manifest.as_slice())];
    all.extend(files);
    raw(desk, &all)
}

fn raw(desk: &Desk, files: &[(&str, &[u8])]) -> PathBuf {
    let path = desk.at("backups").join("raw.zip");
    let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
    for (name, bytes) in files {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
    path
}

#[test]
fn export_reports_folders_that_cannot_be_listed_but_accepts_absent_ones() {
    let desk = Desk::new();
    desk.export();
    for name in ["threads", "media", "project-memory"] {
        desk.write(name, "not a directory");
    }
    let saved = export(&desk.home(), &desk.file()).unwrap();
    assert_eq!(saved.skipped.len(), 3);
    for name in ["threads", "media", "project-memory"] {
        assert!(saved.skipped.iter().any(|message| message.contains(name)));
    }
}

#[test]
fn a_backup_holds_the_users_own_data_and_nothing_else() {
    let (desk, id) = full();
    let file = desk.export();
    let mut expected = vec![
        "automations.json".to_owned(),
        "manifest.json".into(),
        "media/1766-0/bild.png".into(),
        "preferences.md".into(),
        "project-memory/abc/decisions.json".into(),
        "projects.json".into(),
        format!("project-files/p-{id}/plan.txt"),
        "settings.json".into(),
        "skill-library.json".into(),
        "skills/mine/SKILL.md".into(),
        "skills/mine/scripts/run.txt".into(),
        "theme.json".into(),
    ];
    for part in ["ledger.jsonl", "meta.json", "waiting.json"] {
        expected.push(format!("threads/{id}/{part}"));
    }
    expected.sort();
    assert_eq!(names(&file), expected);
    // Only the backup itself is in the chosen folder.
    assert_eq!(children(&desk.at("backups")).len(), 1);
}

#[test]
fn a_fresh_home_gets_everything_and_nothing_starts_by_itself() {
    let (from, id) = full();
    let file = from.export();
    let to = Desk::new();
    let (staged, preview) = open(&to.home(), &file).unwrap();
    assert_eq!(
        (preview.new_conversations, preview.kept_conversations),
        (1, 0)
    );
    assert_eq!(preview.lowered_trust, 1);
    assert_eq!(preview.approved_projects, 1);
    assert_eq!(preview.guarded.len(), 1);
    assert_eq!(preview.guarded[0].key, "gate.permissions");
    assert!(preview.guarded[0].backup.contains("delete: deny"));
    assert_eq!(
        preview.preferences_text.as_deref(),
        Some("Write short sentences.")
    );
    assert_eq!(preview.schedules.new, ["Check the mail"]);
    let done = apply(&to.home(), staged, ImportChoices::default(), |edit| {
        to.save(edit)
    })
    .unwrap();
    assert_eq!(
        done,
        ImportDone {
            conversations: 1,
            ..Default::default()
        }
    );

    let meta = to.store().meta(&id).unwrap();
    assert_eq!((meta.session_id, meta.trust), (None, Trust::Standard));
    // The attachment is found in this home.
    let image = to.home().join("media/1766-0/bild.png");
    assert_eq!(std::fs::read(&image).unwrap(), [1, 2, 3]);
    let entries = to.store().entries(&id).unwrap();
    let shown = entries.iter().find_map(|entry| match &entry.event {
        ThreadEvent::UserMessage { attachments, .. } => attachments.first(),
        _ => None,
    });
    let shown: &MediaFile = shown.unwrap();
    assert_eq!(Path::new(&shown.path), image);
    let waiting: harness_contracts::WaitingInbox =
        serde_json::from_str(&to.read(&format!("threads/{id}/waiting.json"))).unwrap();
    assert_eq!(Path::new(&waiting.pending[0].attachments[0].path), image);

    let settings = crate::settings::load_from(&to.home().join("settings.json")).unwrap();
    assert_eq!(settings.workers.max_parallel, 7);
    assert!(settings.gate.permissions.is_empty() && settings.project_servers.is_empty());
    let schedules = crate::automations::load(&to.home()).unwrap().schedules;
    assert!(!schedules[0].enabled);
    assert_eq!(schedules[0].choice.trust, ThreadChoice::default().trust);
    assert_eq!(to.read("preferences.md"), "Write short sentences.");
    assert!(to.read("theme.json").contains("#ff0000"));
    // Only the project whose chat came along, and its agent waits for the user.
    let projects = crate::projects::load(&to.home()).unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!((&projects[0].chat, projects[0].paused), (&id, true));
    assert_eq!(projects[0].memory, ["Prices are in SEK"]);
    assert_eq!(projects[0].repositories.len(), 1);
    assert_eq!(to.read(&format!("project-files/p-{id}/plan.txt")), "plan");
    let skills = crate::skills::Catalog::new(&to.home(), None, "fake")
        .list()
        .unwrap();
    let mine = skills.iter().find(|skill| skill.name == "mine").unwrap();
    assert!(!mine.enabled);
    assert!(leftovers(&to.home()).is_empty());
}

#[test]
fn a_backup_made_while_a_thread_writes_ends_at_a_whole_line() {
    let (desk, id) = full();
    let ledger = desk.home().join(format!("threads/{id}/ledger.jsonl"));
    let whole = std::fs::read(&ledger).unwrap();
    // Half of the line a running thread is writing at this moment.
    let mut file = File::options().append(true).open(&ledger).unwrap();
    file.write_all(b"{\"seq\":99,\"at\":\"20").unwrap();
    let backup = desk.export();
    let mut archive = zip::ZipArchive::new(File::open(backup).unwrap()).unwrap();
    let mut packed = Vec::new();
    std::io::copy(
        &mut archive
            .by_name(&format!("threads/{id}/ledger.jsonl"))
            .unwrap(),
        &mut packed,
    )
    .unwrap();
    assert_eq!(packed, whole);
    assert_eq!(Desk::new().import(&desk.file(), ALL).conversations, 1);
}

#[test]
fn threads_that_write_during_an_export_still_give_a_backup_that_opens() {
    let (desk, _) = full();
    let id = desk.thread("Busy", Vec::new());
    let started = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let mut thread = desk.store().open(&id).unwrap();
            started.wait();
            for number in 0..200 {
                thread
                    .append(said(&format!("message {number}"), None))
                    .unwrap();
            }
        });
        started.wait();
        desk.export();
    });
    assert_eq!(Desk::new().import(&desk.file(), ALL).conversations, 2);
}

#[test]
fn refusing_an_existing_target_preserves_it_and_a_blocked_rename_leaves_no_temporary_file() {
    let (desk, _) = full();
    desk.export();
    let before = std::fs::read(desk.file()).unwrap();
    // A refused export to the existing target must leave its contents alone.
    assert!(
        export(&desk.at("backups"), &desk.file())
            .unwrap_err()
            .contains("outside")
    );
    // The home itself is no place for a backup.
    let inside = desk.home().join("media");
    assert!(
        export(&desk.home(), &inside.join("a.zip"))
            .unwrap_err()
            .contains("outside")
    );
    // A folder in the way of the final name.
    let blocked = desk.at("backups").join("blocked.zip");
    std::fs::create_dir(&blocked).unwrap();
    std::fs::write(blocked.join("x"), "x").unwrap();
    assert!(export(&desk.home(), &blocked).is_err());
    assert_eq!(children(&desk.at("backups")).len(), 2);
    assert_eq!(std::fs::read(desk.file()).unwrap(), before);
}

#[test]
fn a_damaged_conversation_is_named_and_the_rest_is_saved() {
    let (desk, _) = full();
    let id = desk.thread("Broken", Vec::new());
    desk.write(&format!("threads/{id}/ledger.jsonl"), "nonsense\n");
    let saved = export(&desk.home(), &desk.file()).unwrap();
    assert_eq!(saved.conversations, 1);
    assert_eq!(saved.skipped.len(), 1);
    assert!(saved.skipped[0].contains("Broken"));
    assert_eq!(Desk::new().import(&desk.file(), ALL).conversations, 1);
}

#[test]
fn unsaved_work_and_loose_files_are_named_before_a_backup() {
    let (desk, id) = full();
    assert_eq!(check(&desk.home()).unwrap().loose, []);
    desk.write(&format!("scratch/{id}/notes.txt"), "x");
    let found = check(&desk.home()).unwrap();
    assert_eq!(found.loose.len(), 1);
    assert_eq!(found.loose[0].title, "First");
    assert_eq!(found.unsaved, []);

    // A thread's own copy with a file that was never committed, also while the thread is open.
    use crate::worktree::{git, thread_directory};
    let project = desk.at("project");
    git(&project, &["init", "-q"]).unwrap();
    let commit = "-c user.name=T -c user.email=t@localhost commit -q --allow-empty -m start";
    git(&project, &commit.split(' ').collect::<Vec<_>>()).unwrap();
    let copy = thread_directory(&project, &[&project], &desk.home(), true).unwrap();
    let thread = desk
        .store()
        .create("Copy", "fake", Some(&copy.to_string_lossy()))
        .unwrap();
    assert_eq!(check(&desk.home()).unwrap().unsaved, []);
    std::fs::write(copy.join("new.txt"), "x").unwrap();
    let found = check(&desk.home()).unwrap();
    assert_eq!(found.unsaved.len(), 1);
    assert_eq!(found.unsaved[0].title, "Copy");

    // On another computer the thread goes back to the project the copy came from.
    let file = desk.export();
    assert!(!names(&file).iter().any(|name| name.contains("new.txt")));
    std::fs::remove_dir_all(&copy).unwrap();
    let to = Desk::new();
    to.import(&file, ImportChoices::default());
    let imported = to.store().meta(&thread.meta().id).unwrap().project.unwrap();
    assert_eq!(
        Path::new(&imported).canonicalize().unwrap(),
        project.canonicalize().unwrap()
    );
}
