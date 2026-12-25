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
fn memory_is_added_changed_and_removed_by_its_words() {
    let home = tempfile::tempdir().unwrap();
    let mut project = create(home.path(), "One", "", "t1").unwrap();
    let mut write =
        |before, text, by_agent| write_memory(&mut project, before, text, by_agent).map(drop);
    write(None, Some("Use\n pnpm"), false).unwrap();
    write(None, Some("Ship on Fridays"), false).unwrap();
    write(Some("Ship on Fridays"), Some("Ship on Mondays"), false).unwrap();
    write(Some("Use pnpm"), None, false).unwrap();
    // The same words are kept once, and stay the user's.
    write(None, Some("Ship on Mondays"), true).unwrap();
    for (before, text) in [
        (Some("Use pnpm"), Some("x")),
        (None, None),
        (None, Some(" ")),
        (None, Some("x".repeat(1_001).as_str())),
    ] {
        assert!(write(before, text, false).is_err());
    }
    assert_eq!(project.memory, ["Ship on Mondays"]);
    assert!(project.saved_by_agent.is_empty());
}

#[test]
fn an_agent_changes_only_what_agents_saved() {
    let home = tempfile::tempdir().unwrap();
    let mut project = create(home.path(), "One", "", "t1").unwrap();
    write_memory(&mut project, None, Some("Ask before deploying"), false).unwrap();
    write_memory(&mut project, None, Some("Port is 3000"), true).unwrap();
    for text in [None, Some("Deploy at will")] {
        let refused = write_memory(&mut project, Some("Ask before deploying"), text, true);
        assert!(refused.unwrap_err().contains("The user wrote"));
    }
    write_memory(
        &mut project,
        Some("Port is 3000"),
        Some("Port is 4000"),
        true,
    )
    .unwrap();
    assert_eq!(project.memory, ["Ask before deploying", "Port is 4000"]);
    assert!(project.saved_by_agent.keys().eq(["Port is 4000"]));
    assert_eq!(
        memory_lines(&project),
        "Written by the user, who alone changes them:\n- Ask before deploying\nSaved by agents:\n- Port is 4000"
    );
    // Words that are there already are not doubled, and a line the user changes becomes theirs.
    write_memory(
        &mut project,
        Some("Port is 4000"),
        Some("Ask before deploying"),
        true,
    )
    .unwrap();
    assert_eq!(project.memory, ["Ask before deploying"]);
    write_memory(&mut project, None, Some("Use npm"), true).unwrap();
    write_memory(&mut project, Some("Use npm"), Some("Use pnpm"), false).unwrap();
    assert!(project.saved_by_agent.is_empty());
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
            "- Prices are in kronor",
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
