use super::*;

fn repository(path: &str, name: &str) -> ProjectRepository {
    ProjectRepository {
        name: name.into(),
        path: path.into(),
        github: None,
        by_agent: false,
    }
}

#[test]
fn a_broken_file_is_reported_and_kept() {
    let home = tempfile::tempdir().unwrap();
    assert!(load(home.path()).unwrap().is_empty());
    std::fs::write(path(home.path()), "{ notes").unwrap();
    assert!(load(home.path()).unwrap_err().contains("projects.json"));
    assert!(create(home.path(), "App", "", "t1").is_err());
    assert_eq!(
        std::fs::read_to_string(path(home.path())).unwrap(),
        "{ notes"
    );
}

#[test]
fn a_refused_change_saves_nothing() {
    let home = tempfile::tempdir().unwrap();
    let project = create(home.path(), "  My   app ", " About it ", "t1").unwrap();
    assert_eq!(
        (project.name.as_str(), project.about.as_str()),
        ("My app", "About it")
    );
    let refused = change(home.path(), &project.id, |project| {
        project.name = "Other".into();
        Err::<(), _>("no".to_owned())
    });
    assert!(refused.is_err());
    assert_eq!(get(home.path(), &project.id).unwrap(), project);
    assert!(change(home.path(), "missing", |_| Ok(())).is_err());
    assert!(create(home.path(), "  ", "", "t2").is_err());
}

#[test]
fn repositories_get_names_of_their_own_and_are_added_once() {
    let home = tempfile::tempdir().unwrap();
    let mut first = create(home.path(), "One", "", "t1").unwrap();
    let mut second = create(home.path(), "Two", "", "t2").unwrap();
    assert!(add_repository(&mut first, repository("/a/app", "app")).1);
    assert!(!add_repository(&mut first, repository("/a/app", "again")).1);
    assert_eq!(
        add_repository(&mut first, repository("/b/app", "App"))
            .0
            .name,
        "App-2"
    );
    assert_eq!(first.repositories.len(), 2);
    // The same folder can be in another project.
    assert!(add_repository(&mut second, repository("/a/app", "app")).1);
}

#[test]
fn memory_is_added_changed_and_removed_by_line() {
    let home = tempfile::tempdir().unwrap();
    let mut project = create(home.path(), "One", "", "t1").unwrap();
    write_memory(&mut project, None, Some("Use\n pnpm"), false).unwrap();
    write_memory(&mut project, None, Some("Ship on Fridays"), false).unwrap();
    write_memory(&mut project, Some(2), Some("Ship on Mondays"), false).unwrap();
    assert_eq!(project.memory, ["Use pnpm", "Ship on Mondays"]);
    write_memory(&mut project, Some(1), None, false).unwrap();
    assert_eq!(project.memory, ["Ship on Mondays"]);
    // Who saved a line follows it, and the same words are kept once.
    write_memory(&mut project, None, Some("Ship on Mondays"), true).unwrap();
    assert!(project.saved_by_agent.is_empty() && project.memory.len() == 1);
    write_memory(&mut project, Some(1), Some("Ship on Tuesdays"), true).unwrap();
    assert!(project.saved_by_agent.contains_key("Ship on Tuesdays"));
    write_memory(&mut project, Some(1), Some("Ship on Mondays"), false).unwrap();
    assert!(project.saved_by_agent.is_empty());
    for (line, text) in [
        (Some(0), Some("x")),
        (Some(2), Some("x")),
        (None, None),
        (None, Some(" ")),
    ] {
        assert!(write_memory(&mut project, line, text, false).is_err());
    }
    assert!(write_memory(&mut project, None, Some(&"x".repeat(1_001)), false).is_err());
}

#[test]
fn the_chat_leads_and_a_thread_knows_the_other_repositories() {
    let home = tempfile::tempdir().unwrap();
    let project = create(home.path(), "Shop", "A web shop", "t1").unwrap();
    change(home.path(), &project.id, |project| {
        add_repository(project, repository("/a/api", "api"));
        write_memory(project, None, Some("Prices are in kronor"), false)
    })
    .unwrap();
    let told = |chat| {
        let project = project.id.clone();
        for_prompt(home.path(), &ProjectMember { project, chat }).unwrap()
    };
    for text in [told(true), told(false)] {
        for part in [
            "Shop",
            "A web shop",
            "api: /a/api",
            "1. Prices are in kronor",
        ] {
            assert!(text.contains(part), "{part} in {text}");
        }
    }
    assert!(told(true).contains("start_thread"));
    assert!(!told(false).contains("start_thread"));
}

#[test]
fn every_agent_is_told_which_files_the_project_has() {
    let home = tempfile::tempdir().unwrap();
    let id = create(home.path(), "Shop", "", "t1").unwrap().id;
    let told = |chat| {
        let project = id.clone();
        for_prompt(home.path(), &ProjectMember { project, chat }).unwrap()
    };
    assert!(!told(false).contains("Files there now"));
    let folder = files::make(home.path(), &id).unwrap();
    std::fs::create_dir(folder.join("notes")).unwrap();
    std::fs::write(folder.join("plan.md"), "First the prices").unwrap();
    std::fs::write(folder.join("notes").join("prices.md"), "x").unwrap();
    let nested = Path::new("notes").join("prices.md");
    let listed = format!("Files there now:\n- {}\n- plan.md\n", nested.display());
    let before = told(false);
    assert!(told(true).contains(&listed) && before.contains(&listed));
    // New words in a file are no reason to tell every agent everything again.
    std::fs::write(folder.join("plan.md"), "First the images").unwrap();
    assert_eq!(told(false), before);
    for number in 0..40 {
        std::fs::write(folder.join(format!("{number}.txt")), "x").unwrap();
    }
    assert!(told(false).contains("- and 12 older"));
}
