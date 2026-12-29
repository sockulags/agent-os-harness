use super::*;
use serde_json::json;
use tools::SkillTools;

fn skill(name: &str, body: &str) -> String {
    format!("---\nname: {name}\ndescription: >-\n  Draw\n  a chart\n---\n{body}")
}
fn local(dir: &Path, folder: &str, name: &str) {
    let path = dir.join(folder).join(name);
    std::fs::create_dir_all(&path).unwrap();
    std::fs::write(path.join("SKILL.md"), skill(name, folder)).unwrap();
}

#[test]
fn metadata_is_bounded_and_instructions_are_read_only_when_requested() {
    assert_eq!(parse(&skill("bars", "Do it")).unwrap().1, "Draw a chart");
    for invalid in [
        skill("../bars", "body"),
        skill("save-skill", "body"),
        skill("bars", " "),
        skill("bars", &"big".repeat(LIMIT)),
        "name: bars".into(),
    ] {
        assert!(parse(&invalid).is_err());
    }
    let dir = tempfile::tempdir().unwrap();
    let main = SkillTools::new(dir.path(), dir.path(), "fake", true);
    let list = main.describe(crate::mcp::thread_tools());
    let json = list.to_string();
    assert!(json.contains("present") && json.contains("write_skill"));
    for stale in ["Lucas", "worker.md", "Preserve uncertainty"] {
        assert!(!json.contains(stale), "stale tool instructions: {stale}");
    }
    for retired in ["begin_stage", "end_run", "read_playbook", "gate_status"] {
        assert!(!json.contains(retired), "{retired}");
        assert!(!main.allows(retired, crate::mcp::thread_tools(), true));
    }
    let worker = SkillTools::new(dir.path(), dir.path(), "fake", false);
    assert!(
        !worker
            .describe(crate::mcp::worker_tools())
            .to_string()
            .contains("write_skill")
    );
    assert!(
        worker
            .call("write_skill", &json!({"markdown":skill("foo","hi")}))
            .unwrap()
            .is_error
    );
    assert!(
        worker
            .call("read_skill", &json!({"id":"present"}))
            .unwrap()
            .text
            .contains("Preserve uncertainty")
    );
}

#[test]
fn editing_restoring_and_disabling_the_builtin_preserves_the_original() {
    let dir = tempfile::tempdir().unwrap();
    let tools = SkillTools::new(dir.path(), dir.path(), "fake", true);
    let catalog = Catalog::new(dir.path(), None, "fake");
    let edited = skill("present", "Draw figures");
    catalog
        .change(SkillChange::Save {
            name: "present".into(),
            markdown: edited.clone(),
        })
        .unwrap();
    assert_eq!(catalog.inspect("global:present", Some(1)).unwrap(), PRESENT);
    catalog
        .change(SkillChange::Restore {
            name: "present".into(),
            version: 1,
        })
        .unwrap();
    assert_eq!(catalog.inspect("global:present", Some(2)).unwrap(), edited);
    assert_eq!(catalog.inspect("global:present", Some(3)).unwrap(), PRESENT);
    catalog
        .change(SkillChange::Enable {
            id: "global:present".into(),
            enabled: false,
        })
        .unwrap();
    assert!(
        tools
            .call("read_skill", &json!({"id":"present"}))
            .unwrap()
            .is_error
    );
    assert_eq!(tools.expand("/present a flow"), "/present a flow");
    let left = tools.call("list_skills", &json!({})).unwrap().text;
    assert!(!left.contains("global:present") && left.contains("global:proof"));

    // An imported version must respect the local switch. Explicit restore activates it.
    catalog
        .update(|library| {
            library.save(Version {
                markdown: edited,
                github: None,
                directory: None,
            })
        })
        .unwrap();
    assert_eq!(tools.expand("/present a flow"), "/present a flow");
    catalog
        .change(SkillChange::Restore {
            name: "present".into(),
            version: 1,
        })
        .unwrap();
    assert_ne!(tools.expand("/present a flow"), "/present a flow");
}

#[test]
fn a_skill_counts_anywhere_in_a_message_but_a_path_or_a_late_save_does_not() {
    let dir = tempfile::tempdir().unwrap();
    let tools = SkillTools::new(dir.path(), dir.path(), "fake", true);
    let uses = |name: &str| {
        format!("Use the skill `{name}` via harness.read_skill with id `global:{name}`.")
    };
    assert_eq!(
        tools.expand("/present a flow"),
        format!("{}\n\na flow", uses("present"))
    );
    let sentence = "Compare them with /present, then /proof. Use /present once.";
    assert_eq!(
        tools.expand(sentence),
        format!("{}\n{}\n\n{sentence}", uses("present"), uses("proof"))
    );
    for plain in [
        "Read /present/notes.md and docs/present",
        "/unknown task",
        "Later /save-skill bars",
    ] {
        assert_eq!(tools.expand(plain), plain);
    }
    // Words inside a sentence never grant saving.
    tools
        .call("write_skill", &json!({"markdown": skill("bars", "x")}))
        .unwrap();
    assert!(
        Catalog::new(dir.path(), None, "fake")
            .inspect("global:bars", None)
            .is_err()
    );
}

#[test]
fn publication_is_bound_to_the_reviewed_contents_and_grants_are_single_use() {
    let dir = tempfile::tempdir().unwrap();
    let tools = SkillTools::new(dir.path(), dir.path(), "fake", true);
    let catalog = Catalog::new(dir.path(), None, "fake");
    let propose = |name: &str, text: &str| {
        assert!(
            !tools
                .call(
                    "write_skill",
                    &json!({"markdown":skill(name,text),"activate":true})
                )
                .unwrap()
                .is_error
        )
    };
    propose("bars", "old");
    propose("bars", "new");
    assert!(
        catalog
            .change(SkillChange::Publish {
                name: "bars".into(),
                markdown: skill("bars", "old")
            })
            .is_err()
    );
    assert!(
        tools
            .call("read_skill", &json!({"id":"draft:bars"}))
            .unwrap()
            .is_error
    );
    tools.expand("/save-skill bars use horizontal bars");
    propose("other", "no grant");
    propose("bars", "authorized");
    propose("bars", "replacement");
    assert_eq!(
        catalog.inspect("global:bars", None).unwrap(),
        skill("bars", "authorized")
    );
    assert_eq!(
        catalog.inspect("draft:bars", None).unwrap(),
        skill("bars", "replacement")
    );
    tools.expand("/save-skill other");
    tools.finish_turn();
    propose("other", "late");
    assert!(catalog.inspect("global:other", None).is_err());
}

#[test]
fn scoped_skills_and_ambiguous_names_never_silently_replace_a_shared_skill() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    local(p, ".codex/skills", "test-156-codex");
    local(p, ".claude/skills", "test-156-claude");
    local(p, ".gemini/skills", "test-156-gemini");
    local(p, ".agents/skills", "shared-local");
    local(p, ".harness/skills", "present");
    for provider in ["codex", "claude", "gemini"] {
        let catalog = Catalog::new(p, Some(p), provider);
        let rows = catalog.list().unwrap();
        let scoped = rows
            .iter()
            .filter(|s| s.name.starts_with("test-156-"))
            .collect::<Vec<_>>();
        assert_eq!(scoped.len(), 1);
        assert!(scoped[0].name.ends_with(provider));
        assert!(catalog.inspect("present", None).is_err());
        assert_eq!(catalog.inspect("global:present", None).unwrap(), PRESENT);
        assert!(catalog.inspect("shared-local", None).is_ok());
    }
    assert!(
        Catalog::new(p, None, "fake")
            .inspect("shared-local", None)
            .is_err()
    );
    let tools = SkillTools::new(p, p, "fake", true);
    assert_eq!(tools.expand("/native task"), "/native task");
    assert_eq!(tools.expand("/present task"), "/present task");
}

#[test]
fn resource_reads_stay_inside_the_selected_skill() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    local(p, "skills", "source");
    let root = p.join("skills/source");
    std::fs::write(root.join("guide.md"), "inside").unwrap();
    std::fs::write(p.join("private.md"), "secret").unwrap();
    let tools = SkillTools::new(p, p, "fake", true);
    let read = |file: &str| {
        tools
            .call("read_skill", &json!({"id":"source","file":file}))
            .unwrap()
    };
    assert_eq!(read("guide.md").text, "inside");
    for file in [
        "../../private.md",
        "..\\private.md",
        "/private.md",
        "file:private.md",
        ".git/config",
    ] {
        assert!(read(file).is_error);
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(p.join("private.md"), root.join("link")).unwrap();
        assert!(read("link").is_error);
    }
}

#[test]
fn the_slides_skill_brings_its_styles_and_the_users_own() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    let tools = SkillTools::new(p, p, "fake", true);
    let read = |file: &str| {
        tools
            .call("read_skill", &json!({"id": "slides", "file": file}))
            .unwrap()
    };
    assert!(read("style").text.contains("styles/squad.html"));
    let text = read("styles/squad.html").text;
    assert!(text.contains("<style data-style=\"Squad\">"));
    for layout in [
        "title",
        "chapter",
        "statement",
        "points",
        "picture",
        "compare",
        "steps",
        "numbers",
        "chart",
        "quote",
        "closing",
    ] {
        assert!(text.contains(&format!("<section class=\"{layout}\">")));
    }
    assert!(read("charts.md").text.contains("data-chart"));
    assert!(read("../proof/SKILL.md").is_error);

    let deck = "<style data-style=\"Squad\"></style><section>mine</section>";
    std::fs::write(p.join("talk.slides.html"), deck).unwrap();
    let save = |tools: &SkillTools| {
        let arguments = json!({"path": "talk.slides.html", "name": "Our talks"});
        tools.call("save_slide_style", &arguments).unwrap()
    };
    assert!(save(&SkillTools::new(p, p, "fake", false)).is_error);
    assert!(!save(&tools).is_error);
    assert!(save(&tools).text.contains("already"));
    assert!(read("style").text.contains("- Our talks"));
    assert!(read("style/our talks").text.contains("mine</section>"));
}
