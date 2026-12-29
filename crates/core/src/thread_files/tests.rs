use super::*;

struct Folder {
    temp: tempfile::TempDir,
    root: PathBuf,
    store: ThreadStore,
    id: String,
}

fn folder() -> Folder {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    fs::create_dir_all(root.join("docs")).unwrap();
    fs::write(root.join("docs/plan.md"), "# Plan\r\n\r\nOne\r\n").unwrap();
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

impl Folder {
    fn read(&self, path: &str) -> Result<ThreadFile, String> {
        read(&self.store, &self.id, path)
    }
    fn save(&self, text: &str, seen: &str) -> FileSave {
        save(&self.store, &self.id, "docs/plan.md", text, seen).unwrap()
    }
}

#[test]
fn a_save_keeps_every_byte_and_names_the_new_contents() {
    let folder = folder();
    let file = folder.read("docs/plan.md").unwrap();
    assert_eq!(file.text, "# Plan\r\n\r\nOne\r\n");
    let text = "# Plan\r\n\r\nTwo\r\n";
    let FileSave::Saved { stamp } = folder.save(text, &file.stamp) else {
        panic!("not saved");
    };
    assert_eq!(
        fs::read(folder.root.join("docs/plan.md")).unwrap(),
        text.as_bytes()
    );
    assert_eq!(folder.read("docs/plan.md").unwrap().stamp, stamp);
}

#[test]
fn a_save_over_contents_the_user_has_not_seen_returns_them_instead() {
    let folder = folder();
    let file = folder.read("docs/plan.md").unwrap();
    fs::write(folder.root.join("docs/plan.md"), "The agent's").unwrap();
    let FileSave::Changed { file: now } = folder.save("Mine", &file.stamp) else {
        panic!("saved over it");
    };
    assert_eq!(now.text, "The agent's");
    assert_eq!(folder.read("docs/plan.md").unwrap(), now);
}

#[test]
fn an_absolute_path_inside_the_folder_opens_and_anything_outside_does_not() {
    let folder = folder();
    let whole = folder.root.join("docs/plan.md");
    assert_eq!(
        folder.read(whole.to_str().unwrap()).unwrap().path,
        "docs/plan.md"
    );
    let secret = folder.temp.path().join("secret.txt");
    fs::write(&secret, "no").unwrap();
    fs::create_dir(folder.root.join(".git")).unwrap();
    fs::write(folder.root.join(".git/config"), "no").unwrap();
    fs::write(folder.root.join("pic.bin"), b"\0\x01").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&secret, folder.root.join("link.txt")).unwrap();
    for path in [
        "../secret.txt",
        secret.to_str().unwrap(),
        "link.txt",
        ".git/config",
        "pic.bin",
        "docs",
        "none.md",
    ] {
        assert!(folder.read(path).is_err(), "{path}");
    }
}

#[cfg(unix)]
#[test]
fn a_script_can_still_be_run_after_a_save() {
    use std::os::unix::fs::PermissionsExt;
    let folder = folder();
    let path = folder.root.join("docs/plan.md");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    let file = folder.read("docs/plan.md").unwrap();
    folder.save("new", &file.stamp);
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o755
    );
}

#[test]
fn the_list_leaves_out_what_git_ignores_and_works_without_git() {
    let folder = folder();
    fs::write(folder.root.join("a.log"), "").unwrap();
    fs::create_dir(folder.root.join("node_modules")).unwrap();
    fs::write(folder.root.join("node_modules/x.js"), "").unwrap();
    assert_eq!(
        list(&folder.store, &folder.id).unwrap(),
        ["a.log", "docs/plan.md"]
    );
    fs::write(folder.root.join(".gitignore"), "*.log\nnode_modules\n").unwrap();
    crate::worktree::git(&folder.root, &["init", "-q"]).unwrap();
    assert_eq!(
        list(&folder.store, &folder.id).unwrap(),
        [".gitignore", "docs/plan.md"]
    );
}

#[test]
fn a_page_gets_the_pictures_in_the_folder_and_nothing_else() {
    let folder = folder();
    fs::write(folder.root.join("shop.PNG"), [1, 2, 3]).unwrap();
    fs::write(folder.root.join("key.txt"), "secret").unwrap();
    fs::write(folder.temp.path().join("outside.png"), [1]).unwrap();
    let picture = |path| picture(&folder.store, &folder.id, path);
    assert_eq!(picture("shop.PNG").unwrap(), "data:image/png;base64,AQID");
    assert!(picture("key.txt").is_err());
    assert!(picture("../outside.png").is_err());
}

#[test]
fn only_film_and_sound_inside_the_folder_is_played() {
    let folder = folder();
    fs::write(folder.root.join("demo.MP4"), [1]).unwrap();
    fs::write(folder.root.join("key.txt"), "secret").unwrap();
    fs::write(folder.temp.path().join("outside.mp4"), [1]).unwrap();
    let playable = |path| playable(&folder.store, &folder.id, path);
    let root = folder.root.canonicalize().unwrap();
    assert_eq!(playable("demo.MP4").unwrap(), root.join("demo.MP4"));
    #[cfg(unix)]
    std::os::unix::fs::symlink(
        folder.temp.path().join("outside.mp4"),
        folder.root.join("link.mp4"),
    )
    .unwrap();
    for path in ["key.txt", "../outside.mp4", "link.mp4", "none.mp4"] {
        assert!(playable(path).is_err(), "{path}");
    }
}

#[test]
fn new_media_never_writes_over_a_file_or_leaves_the_folder() {
    let folder = folder();
    let add = |path| add_media(&folder.store, &folder.id, path, &[1, 2]);
    assert_eq!(add("docs/media/shop.png").unwrap(), "docs/media/shop.png");
    assert_eq!(add("docs/media/shop.png").unwrap(), "docs/media/shop-2.png");
    assert_eq!(
        fs::read(folder.root.join("docs/media/shop-2.png")).unwrap(),
        [1, 2]
    );
    for path in [
        "../out.png",
        "/out.png",
        ".git/out.png",
        "run.sh",
        "docs/plan.md",
        "png",
        "C:out.png",
        "a\\out.png",
    ] {
        assert!(add(path).is_err(), "{path}");
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(folder.temp.path(), folder.root.join("away")).unwrap();
        assert!(add("away/out.png").is_err());
        assert!(!folder.temp.path().join("out.png").exists());
    }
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
    let create = |path, text| create_slides(&folder.store, &folder.id, path, text);
    let path = "docs/new/talk.slides.html";
    assert_eq!(create(path, "one").unwrap(), path);
    assert!(create(path, "two").is_err());
    assert_eq!(folder.read(path).unwrap().text, "one");
    for path in [
        "../talk.slides.html",
        "/talk.slides.html",
        ".git/talk.slides.html",
        "docs/talk.html",
        "C:talk.slides.html",
    ] {
        assert!(create(path, "").is_err(), "{path}");
    }
    let long = "a".repeat(MAX_BYTES as usize + 1);
    assert!(create("long.slides.html", &long).is_err());
}
