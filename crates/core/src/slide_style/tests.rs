use super::*;

const DECK: &str = "<style data-style=\"Squad\">a{}</style>\n<body>\n<section class=\"title\">\n  <h1>One</h1>\n</section>\n\n<section class=\"points\">b</section>\n<section class=\"points\"><section>c</section></section>\n<section class=\"picture\"><img alt=\"\" src=\"img/a%20b.png\"><img src='big.png'><img src=\"data:,x\"><img src=\"../../out.png\"></section>\n</body>\n";

fn setup() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let (home, root) = (base.join("home"), base.join("shop"));
    fs::create_dir_all(root.join("docs/img")).unwrap();
    fs::write(root.join("docs/launch.slides.html"), DECK).unwrap();
    fs::write(root.join("docs/img/a b.png"), "AB").unwrap();
    fs::write(root.join("docs/big.png"), "x".repeat(300_000)).unwrap();
    fs::write(base.join("out.png"), "secret").unwrap();
    (dir, home, root)
}

#[test]
fn a_deck_becomes_a_style_that_stands_alone() {
    let (_dir, home, root) = setup();
    let save = |name, replace| save_from(&root, &home, "docs/launch.slides.html", name, replace);
    assert_eq!(save("  Our   shop ", false).unwrap(), None);
    let styles = list(&home).unwrap();
    assert_eq!(styles[0].name, "Our shop");
    let text = &styles[0].text;
    assert!(text.starts_with("<style data-style=\"Our shop\">a{}</style>"));
    assert_eq!(slides(text).len(), 3);
    assert!(text.contains("<section class=\"points\">b</section>\n<section class=\"picture\">"));
    assert!(
        text.contains(
            "src=\"data:image/png;base64,QUI=\"><img src=\"\"><img src=\"data:,x\"><img src=\"\">"
        ),
        "{text}"
    );

    // A name that is taken stays as it was until the user says so.
    assert!(save("our SHOP", false).unwrap_err().contains("already"));
    assert_eq!(save("our SHOP", true).unwrap().as_ref(), Some(text));
    let styles = list(&home).unwrap();
    assert_eq!(styles.len(), 1);
    assert_eq!(
        set(&home, &styles[0].name, None).unwrap(),
        Some(styles[0].text.clone())
    );
    assert!(list(&home).unwrap().is_empty());
}

#[test]
fn a_style_gets_another_name_inside_and_out() {
    let (_dir, home, root) = setup();
    for name in ["Shop", "Talk"] {
        save_from(&root, &home, "docs/launch.slides.html", name, false).unwrap();
    }
    assert!(
        rename(&home, "Shop", "talk")
            .unwrap_err()
            .contains("already")
    );
    rename(&home, "Shop", "SHOP").unwrap();
    rename(&home, "SHOP", "Board").unwrap();
    let names: Vec<_> = list(&home)
        .unwrap()
        .into_iter()
        .map(|one| one.name)
        .collect();
    assert_eq!(names, ["Board", "Talk"]);
    assert!(
        list(&home).unwrap()[0]
            .text
            .contains("data-style=\"Board\"")
    );
    assert!(rename(&home, "Shop", "Other").is_err());
}

#[test]
fn a_name_is_never_a_path_or_the_base_style() {
    let (_dir, home, root) = setup();
    for name in [
        "", "../up", "a/b", "a\\b", "squad", "con", "LPT1.x", ".hidden", "a\"b", "end.",
    ] {
        assert!(
            save_from(&root, &home, "docs/launch.slides.html", name, false).is_err(),
            "{name}"
        );
    }
    assert!(save_from(&root, &home, "docs/img/a b.png", "Fine", false).is_err());
    assert!(!home.exists());
}

#[test]
fn only_a_saved_style_can_be_opened_outside_the_folder() {
    let (_dir, home, root) = setup();
    save_from(&root, &home, "docs/launch.slides.html", "Shop", false).unwrap();
    fs::write(home.join("settings.json"), "{}").unwrap();
    let path = &list(&home).unwrap()[0].path;
    assert_eq!(named(&home, path), Some(PathBuf::from(path)));
    for other in [
        home.join("settings.json"),
        home.join(FOLDER).join("../settings.json"),
        home.join(FOLDER),
    ] {
        assert_eq!(named(&home, other.to_str().unwrap()), None);
    }
}

#[test]
fn an_agent_learns_which_styles_there_are_and_reads_the_one_it_needs() {
    let (_dir, home, root) = setup();
    assert!(
        for_agent(&home, None)
            .unwrap()
            .contains("no styles of their own")
    );
    save_from(&root, &home, "docs/launch.slides.html", "Shop", false).unwrap();
    assert!(for_agent(&home, None).unwrap().ends_with("- Shop"));
    let one = for_agent(&home, Some("shop")).unwrap();
    assert!(one.contains("Shop.slides.html") && one.contains("<h1>One</h1>"));
    assert!(for_agent(&home, Some("../settings")).is_err());
}

#[test]
fn an_agent_reads_the_style_without_long_picture_data() {
    let long = "A".repeat(2000);
    let text = format!(
        "--logo: url(\"data:image/png;base64,{long}\"); <img src='data:image/svg+xml,%3Csvg/%3E'>"
    );
    assert_eq!(
        without_data(&text),
        "--logo: url(\"data:image/png;base64,[left out]\"); <img src='data:image/svg+xml,%3Csvg/%3E'>"
    );
}
