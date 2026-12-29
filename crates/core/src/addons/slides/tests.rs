use super::*;
use crate::skills::tools::SkillTools;
use std::fs;

struct Folder {
    temp: tempfile::TempDir,
    root: std::path::PathBuf,
    store: ThreadStore,
    id: String,
}

fn folder() -> Folder {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    fs::create_dir_all(root.join("docs")).unwrap();
    fs::write(root.join("docs/plan.md"), "# Plan").unwrap();
    let store = ThreadStore::new(temp.path().join("threads"));
    let thread = store.create("Files", "test", root.to_str()).unwrap();
    let id = thread.meta().id.clone();
    Folder {
        temp,
        root,
        store,
        id,
    }
}

fn read(folder: &Folder, path: &str) -> String {
    fs::read_to_string(folder.root.join(path)).unwrap()
}

#[test]
fn a_powerpoint_file_is_read_whole_and_nothing_else_is() {
    let folder = folder();
    fs::write(folder.root.join("talk.PPTX"), [1, 2, 3]).unwrap();
    fs::write(folder.temp.path().join("outside.pptx"), [1]).unwrap();
    let read = |path| presentation(&folder.store, &folder.id, path);
    assert_eq!(read("talk.PPTX").unwrap(), "AQID");
    assert!(read("docs/plan.md").is_err());
    assert!(read("../outside.pptx").is_err());
}

#[test]
fn new_slides_never_write_over_a_file_or_leave_the_folder() {
    let folder = folder();
    let new = |path, text| create(&folder.store, &folder.id, path, text);
    let path = "docs/new/talk.slides.html";
    assert_eq!(new(path, "one").unwrap(), path);
    assert!(new(path, "two").is_err());
    assert_eq!(read(&folder, path), "one");
    for path in [
        "../talk.slides.html",
        "/talk.slides.html",
        ".git/talk.slides.html",
        "docs/talk.html",
        "C:talk.slides.html",
    ] {
        assert!(new(path, "").is_err(), "{path}");
    }
    let long = "a".repeat(2 * 1024 * 1024 + 1);
    assert!(new("long.slides.html", &long).is_err());
}

#[test]
fn the_slides_skill_brings_its_styles_and_the_users_own() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    fs::write(p.join("settings.json"), r#"{"addons":{"slides":true}}"#).unwrap();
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
    fs::write(p.join("talk.slides.html"), deck).unwrap();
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
