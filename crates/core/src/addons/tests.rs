use super::*;
use crate::skills::tools::SkillTools;
use std::fs;

fn told(home: &Path) -> String {
    let tools = SkillTools::new(home, home, "fake", true);
    let list = tools.call("list_skills", &json!({})).unwrap().text;
    tools.describe(crate::mcp::thread_tools()).to_string() + &list
}

fn write(home: &Path, text: &str) {
    fs::write(home.join("settings.json"), text).unwrap();
}

#[test]
fn an_agent_never_hears_of_an_add_on_that_is_off() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let call = |tool: &str, args| SkillTools::new(home, home, "fake", true).call(tool, &args);
    let refused = || {
        call("read_skill", json!({"id": "slides"}))
            .unwrap()
            .is_error
            && call(
                "save_slide_style",
                json!({"path": "a.slides.html", "name": "A"}),
            )
            .unwrap()
            .is_error
    };
    assert!(!told(home).contains("slide") && refused());

    write(home, r#"{"addons":{"slides":true}}"#);
    assert!(told(home).contains("save_slide_style") && !refused_skill(&call));
    // Damage to the file does not take away what the user had.
    crate::settings::load_for_start(home);
    write(home, "{");
    assert!(told(home).contains("save_slide_style"));

    write(home, r#"{"addons":{"slides":false}}"#);
    assert!(!told(home).contains("slide") && refused());
    assert_eq!(said("save_slide_style").unwrap().0, "saved 1 slide style");
}

fn refused_skill(call: &impl Fn(&str, Value) -> Option<crate::mcp::ToolOutcome>) -> bool {
    call("read_skill", json!({"id": "slides"}))
        .unwrap()
        .is_error
}

#[test]
fn a_changed_skill_goes_and_comes_back_with_its_add_on() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    write(home, r#"{"addons":{"slides":true}}"#);
    let markdown = "---\nname: slides\ndescription: My own way\n---\nShort slides.";
    crate::skills::Catalog::new(home, None, "fake")
        .change(harness_contracts::SkillChange::Save {
            name: "slides".into(),
            markdown: markdown.into(),
        })
        .unwrap();
    assert!(told(home).contains("My own way"));
    write(home, "{}");
    assert!(!told(home).contains("My own way"));
    write(home, r#"{"addons":{"slides":true}}"#);
    assert!(told(home).contains("My own way"));
}

#[test]
fn who_already_used_squad_keeps_slides_and_a_new_user_starts_with_the_base() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("new");
    settle(&home).unwrap();
    assert!(!chosen(&home).slides);
    // Threads that come later do not change the choice.
    fs::create_dir_all(home.join("threads/one")).unwrap();
    settle(&home).unwrap();
    assert!(!chosen(&home).slides);

    let home = dir.path().join("used");
    fs::create_dir_all(home.join("threads/one")).unwrap();
    write(&home, r#"{"threads":{"notify":false}}"#);
    settle(&home).unwrap();
    assert!(chosen(&home).slides && chosen(&home).hands_free);
    let settings = crate::settings::load_from(&home.join("settings.json")).unwrap();
    assert!(!settings.threads.notify);

    write(&home, "{");
    assert!(settle(&home).is_err());
    assert_eq!(fs::read_to_string(home.join("settings.json")).unwrap(), "{");
}

#[test]
fn neither_an_agent_nor_a_project_chooses_the_add_ons() {
    use crate::settings_change::{ChangeRequest, SettingsFiles};
    let dir = tempfile::tempdir().unwrap();
    let change = |thread: Option<String>| {
        SettingsFiles::new(dir.path()).change(ChangeRequest {
            scope: harness_contracts::SettingScope::Global,
            project: None,
            key: "addons.slides",
            value: json!(true),
            reason: "Test",
            thread,
        })
    };
    assert!(change(Some("t1".into())).is_err());
    let project = dir.path().join("shop");
    fs::create_dir_all(project.join(".harness")).unwrap();
    fs::write(
        project.join(".harness/settings.json"),
        r#"{"addons":{"slides":true}}"#,
    )
    .unwrap();
    let base = Settings::default();
    let merged = crate::settings::for_project(&base, &project).unwrap();
    assert!(!merged.addons.slides);
    change(None).unwrap();
    assert!(chosen(dir.path()).slides);
}
