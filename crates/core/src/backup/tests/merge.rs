//! Importing into a home that has data of its own.
use super::*;
use harness_contracts::ImportState;

/// Another computer whose data differs from `full`'s everywhere.
fn other(id: &str, from: &Desk) -> Desk {
    let desk = Desk::new();
    let folder = format!("threads/{id}");
    desk.write(
        &format!("{folder}/meta.json"),
        from.read(&format!("{folder}/meta.json")),
    );
    let line = from.read(&format!("{folder}/ledger.jsonl"));
    desk.write(
        &format!("{folder}/ledger.jsonl"),
        line.replace("look", "mine"),
    );
    desk.write(
        "settings.json",
        r#"{"workers": {"maxParallel": 3}, "probe": {}}"#,
    );
    desk.write("theme.json", r##"{"accent": "#0000ff"}"##);
    desk.write("preferences.md", "Mine");
    desk.write("media/1766-0/bild.png", [9]);
    desk.write(
        "skills/mine/SKILL.md",
        "---\nname: mine\ndescription: Other\n---\nOther.",
    );
    desk.write(
        "automations.json",
        json!({"schedules": [schedule("s1", "My own")], "watches": []}).to_string(),
    );
    desk
}

#[test]
fn what_is_here_stays_unless_the_user_chooses_the_backups() {
    let (from, id) = full();
    let new = from.thread("Second", vec![said("hello", None)]);
    let file = from.export();
    let to = other(&id, &from);
    let before = to.files();
    let (staged, preview) = open(&to.home(), &file).unwrap();
    assert_eq!(
        (preview.new_conversations, preview.kept_conversations),
        (1, 1)
    );
    assert_eq!(preview.settings, ImportState::Different);
    assert_eq!(preview.preferences, ImportState::Different);
    assert_eq!(preview.schedules.different, ["Check the mail"]);
    assert_eq!(preview.skills.different, ["mine"]);
    let done = apply(&to.home(), staged, ImportChoices::default(), |edit| {
        to.save(edit)
    })
    .unwrap();
    assert_eq!(done.conversations, 1);
    let after = to.files();
    for (path, bytes) in &before {
        if !path.ends_with("automations.json") {
            assert_eq!(after.get(path), Some(bytes), "{}", path.display());
        }
    }
    let schedules = crate::automations::load(&to.home()).unwrap().schedules;
    assert_eq!(schedules.len(), 1);
    assert!(schedules[0].enabled && schedules[0].message == "My own");
    assert!(to.store().entries(&new).is_ok());
}

#[test]
fn replacing_keeps_the_old_files_and_never_an_old_conversation() {
    let (from, id) = full();
    let file = from.export();
    let to = other(&id, &from);
    let done = to.import(&file, ALL);
    assert_eq!((done.conversations, &done.notes), (0, &Vec::new()));
    assert!(
        to.read(&format!("threads/{id}/ledger.jsonl"))
            .contains("mine")
    );
    assert_eq!(
        std::fs::read(to.home().join("media/1766-0/bild.png")).unwrap(),
        [9]
    );
    assert_eq!(to.read("preferences.md"), "Write short sentences.");
    assert!(to.read("skills/mine/SKILL.md").contains("Do it."));
    let settings = crate::settings::load_from(&to.home().join("settings.json")).unwrap();
    assert_eq!(settings.workers.max_parallel, 7);
    assert_eq!(settings.gate.permissions.len(), 1);
    // Approved servers never come along, whatever is chosen.
    assert!(settings.project_servers.is_empty());
    let schedules = crate::automations::load(&to.home()).unwrap().schedules;
    assert!(!schedules[0].enabled && schedules[0].message == "Check the mail");

    let old = PathBuf::from(done.old_files.unwrap());
    let kept = |name: &str| std::fs::read_to_string(old.join(name)).unwrap();
    assert_eq!(kept("preferences.md"), "Mine");
    assert!(kept("settings.json").contains('3'));
    assert!(kept("theme.json").contains("#0000ff"));
    assert!(kept("skills/mine/SKILL.md").contains("Other"));
    assert!(kept("automations.json").contains("My own"));
    // The same backup again has nothing more to bring.
    let (_, again) = open(&to.home(), &file).unwrap();
    assert_eq!(again.settings, ImportState::Nothing);
    assert_eq!(again.guarded, []);
    assert_eq!(again.preferences, ImportState::Nothing);
    assert_eq!(
        (again.skills.new.len(), again.skills.different.len()),
        (0, 0)
    );
}

#[test]
fn stopping_at_any_point_loses_nothing_and_the_import_can_run_again() {
    let (from, id) = full();
    from.thread("Second", vec![said("hello", None)]);
    let file = from.export();
    for stop in 0.. {
        let to = other(&id, &from);
        let before = to.files();
        let (staged, _) = open(&to.home(), &file).unwrap();
        let mut steps = 0;
        let result = apply_steps(&to.home(), staged, ALL, |edit| to.save(edit), &mut |_| {
            steps += 1;
            if steps > stop {
                Err("stopped".into())
            } else {
                Ok(())
            }
        });
        // Each old file is where it was, or its copy is in the folder for old files.
        let after = to.files();
        for (path, bytes) in &before {
            let name = path.strip_prefix(to.home()).unwrap();
            let safe = after.get(path) == Some(bytes)
                || after
                    .iter()
                    .any(|(at, kept)| at.ends_with(name) && at != path && kept == bytes);
            assert!(safe, "stopped at {stop}: {}", name.display());
        }
        // Every conversation that arrived is whole.
        for meta in to.store().list().unwrap() {
            to.store().entries(&meta.id).unwrap();
        }
        assert_eq!(to.import(&file, ALL).notes, Vec::<String>::new());
        assert_eq!(to.store().list().unwrap().len(), 2);
        assert_eq!(to.read("preferences.md"), "Write short sentences.");
        if result.is_ok() {
            assert!(stop > 8);
            return;
        }
    }
}

#[test]
fn an_import_that_was_cut_off_is_cleaned_up_but_never_an_open_one() {
    let (from, _) = full();
    let file = from.export();
    let to = Desk::new();
    to.write("importing-old/threads/x", "x");
    clean(&to.home());
    assert!(leftovers(&to.home()).is_empty());
    let (staged, _) = open(&to.home(), &file).unwrap();
    clean(&to.home());
    assert_eq!(leftovers(&to.home()).len(), 1);
    assert!(
        open(&to.home(), &file)
            .err()
            .unwrap()
            .contains("Another import")
    );
    drop(staged);
    assert!(leftovers(&to.home()).is_empty() && to.files().is_empty());
    assert!(open(&to.home(), &file).is_ok());
}

#[test]
fn a_locked_setting_stays_and_is_named() {
    let (from, _) = full();
    let file = from.export();
    let to = Desk::new();
    to.write(
        "settings.json",
        r#"{"workers": {"maxParallel": 3}, "settings": {"lockedKeys": ["workers"]}}"#,
    );
    let done = to.import(
        &file,
        ImportChoices {
            settings: true,
            ..Default::default()
        },
    );
    assert_eq!(done.notes.len(), 1);
    assert!(
        done.notes[0].starts_with("workers.maxParallel"),
        "{:?}",
        done.notes
    );
    let settings = crate::settings::load_from(&to.home().join("settings.json")).unwrap();
    assert_eq!(settings.workers.max_parallel, 3);
}

#[test]
fn a_thread_from_another_computer_opens_for_reading_without_its_folder() {
    let (from, id) = full();
    let file = from.export();
    std::fs::remove_dir_all(from.at("project")).unwrap();
    let to = Desk::new();
    let (staged, preview) = open(&to.home(), &file).unwrap();
    assert_eq!(
        preview.missing_folders,
        [from.at("project").display().to_string()]
    );
    apply(&to.home(), staged, ALL, |edit| to.save(edit)).unwrap();
    assert_eq!(to.store().list().unwrap()[0].id, id);
    assert!(!to.store().entries(&id).unwrap().is_empty());
}

#[test]
fn server_secrets_are_not_shown_in_the_preview() {
    let (from, _) = full();
    from.write(
        "settings.json",
        json!({"mcpServers": [{"name": "mail", "command": "node", "args": ["x.js"],
            "env": {"TOKEN": "hunter2"}, "to": ["main"]}]})
        .to_string(),
    );
    let (_staged, preview) = open(&Desk::new().home(), &from.export()).unwrap();
    let shown = &preview.guarded[0];
    assert_eq!(shown.key, "mcpServers");
    assert!(shown.backup.contains("node x.js") && shown.backup.contains("TOKEN"));
    assert!(!shown.backup.contains("hunter2"));
}
