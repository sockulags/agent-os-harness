use super::super::unchanged::{changes, moved};
use super::*;
use std::fs;

/// The check as it was: two Git processes for every file.
fn one_by_one(tree: &Worktree, project: &Path, files: &[String]) -> Vec<String> {
    let mut moved = Vec::new();
    for file in files {
        let then = git(&tree.path, &["rev-parse", &format!("{}:{file}", tree.base)])
            .ok()
            .map(|id| id.trim().to_owned());
        let on_disk = project.join(file);
        let now = if on_disk.exists() {
            let path = on_disk.to_string_lossy();
            git(project, &["hash-object", "--path", file, &path])
                .ok()
                .map(|id| id.trim().to_owned())
        } else {
            None
        };
        if then != now {
            moved.push(file.clone());
        }
    }
    moved
}

/// Both checks on the same files. Returns what they agree on.
fn compared(tree: &Worktree, project: &Path) -> Vec<String> {
    let files = tree.changed_files().unwrap();
    let found = moved(&changes(tree).unwrap(), project).unwrap();
    assert_eq!(found, one_by_one(tree, project, &files), "{files:?}");
    found
}

fn write(root: &Path, name: &str, text: &str) {
    let path = root.join(name);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn commit(project: &Path) {
    git(project, &["add", "-A"]).unwrap();
    let mut args = IDENTITY.to_vec();
    args.extend(["commit", "-q", "-m", "more"]);
    git(project, &args).unwrap();
}

fn names() -> Vec<&'static str> {
    let mut names = vec![
        "plain.txt",
        "-dash.txt",
        "--path",
        "dir/deep/å ö.txt",
        "dir/日本.txt",
        "src/eol.crlf",
        "src/src/twice.txt",
        "src/.gitattributes",
        " space.txt",
        "#hash.txt",
        "0:colon-free",
    ];
    names.retain(|name| cfg!(unix) || !name.contains(':'));
    if cfg!(unix) {
        names.extend([
            "new\nline.txt",
            "\"quoted\".txt",
            "\"open",
            "back\\slash\\101.txt",
            "tab\tand\u{7f}.txt",
            "return\r",
            "end ",
        ]);
    }
    names
}

struct Dice(u64);
impl Dice {
    fn roll(&mut self, sides: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as usize % sides
    }
}

fn clear(path: &Path) {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => fs::remove_dir_all(path).unwrap(),
        Ok(_) => fs::remove_file(path).unwrap(),
        Err(_) => {}
    }
}

/// One change somebody may make to a file, or none at all.
fn disturb(dice: &mut Dice, root: &Path, name: &str) {
    let path = root.join(name);
    if path.parent().is_some_and(|parent| !parent.is_dir()) {
        return;
    }
    match dice.roll(12) {
        0 | 1 => {
            clear(&path);
            fs::write(&path, "the same new text\n").unwrap();
        }
        2 => {
            clear(&path);
            fs::write(&path, format!("text {}\n", dice.roll(3))).unwrap();
        }
        3 => clear(&path),
        4 => {
            clear(&path);
            fs::create_dir(&path).unwrap();
            fs::write(path.join("inside"), "a folder now\n").unwrap();
        }
        5 if path.is_file() => {
            let text = fs::read(&path).unwrap();
            let text = String::from_utf8_lossy(&text).replace('\n', "\r\n");
            fs::write(&path, text).unwrap();
        }
        #[cfg(unix)]
        6 if path.is_file() => {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
        #[cfg(unix)]
        7 => {
            let target = ["plain.txt", "nowhere", "dir"][dice.roll(3)];
            clear(&path);
            std::os::unix::fs::symlink(root.join(target), &path).unwrap();
        }
        _ => {}
    }
}

#[test]
fn random_projects_get_the_same_answer_as_one_file_at_a_time() {
    let rounds = std::env::var("HARNESS_TEST_ROUNDS")
        .ok()
        .and_then(|rounds| rounds.parse().ok())
        .unwrap_or(6);
    let (mut same, mut other) = (0, 0);
    for round in 1..=rounds {
        let mut dice = Dice(0x9e37_79b9_7f4a_7c15_u64.wrapping_mul(round));
        let dir = repo();
        let project = dir.path().join("project");
        let conversion = ["false", "input", "true"][dice.roll(3)];
        git(&project, &["config", "core.autocrlf", conversion]).unwrap();
        write(
            &project,
            ".gitattributes",
            "*.crlf text eol=crlf\n*.txt text=auto\nplain.txt ident\n",
        );
        for name in names() {
            if dice.roll(4) > 0 {
                write(&project, name, &format!("$Id$ {name:?}\none\n"));
            }
        }
        write(&project, "src/.gitattributes", "twice.txt -text\n");
        commit(&project);
        let head = git(&project, &["rev-parse", "HEAD"]).unwrap();
        let module = format!("160000,{},module", head.trim());
        git(&project, &["update-index", "--add", "--cacheinfo", &module]).unwrap();
        fs::create_dir(project.join("module")).unwrap();
        let mut args = IDENTITY.to_vec();
        args.extend(["commit", "-q", "-m", "module"]);
        git(&project, &args).unwrap();
        let tree = create(&project, &dir.path().join("w1")).unwrap();
        let mut all = names();
        all.extend(["dir", "module", "src/lib.rs", "README.md", "new/file.txt"]);
        for name in all {
            disturb(&mut dice, &tree.path, name);
            if dice.roll(3) == 0 {
                disturb(&mut dice, &project, name);
            }
        }
        if dice.roll(2) == 0 {
            git(&project, &["add", "-A"]).unwrap();
        }
        let files = tree.changed_files().unwrap().len();
        let found = compared(&tree, &project).len();
        other += found;
        same += files - found;
        if project.join("src").is_dir() {
            compared(&tree, &project.join("src"));
        }
    }
    assert!(same > 0 && other > 0, "{same} {other}");
}

#[test]
fn a_folder_the_builder_made_a_file_is_refused() {
    let dir = repo();
    let project = dir.path().join("project");
    let tree = create(&project, &dir.path().join("w1")).unwrap();
    fs::remove_dir_all(tree.path.join("src")).unwrap();
    fs::write(tree.path.join("src"), "a file now\n").unwrap();
    assert_eq!(compared(&tree, &project), ["src"]);
    assert!(tree.accept(&project).is_err());
    assert!(project.join("src/lib.rs").is_file());
}

#[test]
fn files_git_cannot_read_stop_neither_the_check_nor_the_refusal() {
    let dir = repo();
    let project = dir.path().join("project");
    let all = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"];
    for name in all {
        write(&project, name, "one\n");
    }
    commit(&project);
    let tree = create(&project, &dir.path().join("w1")).unwrap();
    for name in all {
        write(&tree.path, name, "builder\n");
    }
    tree.changed_files().unwrap();
    // A filter that fails, in the project alone: Git stops at each file that needs it.
    git(&project, &["config", "filter.broken.clean", "exit 1"]).unwrap();
    git(&project, &["config", "filter.broken.required", "true"]).unwrap();
    write(
        &project,
        ".gitattributes",
        "a.txt filter=broken\nc.txt filter=broken\ne.txt filter=broken\n",
    );
    write(&project, "d.txt", "mine\n");
    assert_eq!(
        compared(&tree, &project),
        ["a.txt", "c.txt", "d.txt", "e.txt"]
    );
    assert_eq!(
        tree.accept(&project).unwrap_err(),
        "the project changed these files since the builder started, so its changes were not applied: a.txt, c.txt, d.txt, e.txt. Bring them together by hand, or start a new builder from the project as it is now."
    );
    assert_eq!(fs::read(project.join("b.txt")).unwrap(), b"one\n");
}

#[test]
fn a_staged_edit_and_a_new_file_of_the_same_name_are_kept() {
    let dir = repo();
    let project = dir.path().join("project");
    let tree = create(&project, &dir.path().join("w1")).unwrap();
    write(&tree.path, "README.md", "builder\n");
    write(&tree.path, "new.txt", "builder\n");
    write(&project, "README.md", "mine\n");
    write(&project, "new.txt", "mine\n");
    git(&project, &["add", "-A"]).unwrap();
    assert_eq!(compared(&tree, &project), ["README.md", "new.txt"]);
    assert!(tree.accept(&project).is_err());
    assert_eq!(fs::read(project.join("README.md")).unwrap(), b"mine\n");
    assert_eq!(fs::read(project.join("new.txt")).unwrap(), b"mine\n");
}

#[test]
fn without_a_readable_repository_nothing_is_applied() {
    let dir = repo();
    let project = dir.path().join("project");
    let tree = create(&project, &dir.path().join("w1")).unwrap();
    write(&tree.path, "README.md", "builder\n");
    let found = changes(&tree).unwrap();
    let elsewhere = dir.path().join("plain");
    write(&elsewhere, "README.md", "readme\n");
    assert!(moved(&found, &elsewhere).is_err());
}

#[test]
fn thousands_of_files_take_as_many_git_processes_as_two() {
    // Keep trace configuration in the test child, away from concurrent tests.
    if let Some(root) = std::env::var_os("HARNESS_UNCHANGED_TEST_ROOT") {
        let trace = PathBuf::from(std::env::var_os("GIT_TRACE2_EVENT").unwrap());
        let mut started = Vec::new();
        for (name, count) in [("w1", 2), ("w2", 4000)] {
            let root = PathBuf::from(&root);
            let project = root.join("project");
            let tree = create(&project, &root.join(name)).unwrap();
            for i in 0..count {
                write(&tree.path, &format!("many/{i}.txt"), &format!("{name}\n"));
            }
            let before = fs::read_to_string(&trace).unwrap().len();
            // More answers than a pipe holds: writing first and reading later would hang here.
            let (files, edit) = tree.accept_with_undo(&project).unwrap();
            assert_eq!(files.len(), count);
            let text = fs::read_to_string(&trace).unwrap();
            started.push(text[before..].matches("\"event\":\"start\"").count());
            edit.expect("undo snapshot").undo(&project).unwrap();
            assert_eq!(fs::read(project.join("many/0.txt")).unwrap(), b"start\n");
        }
        assert_eq!(started[0], started[1]);
        return;
    }
    let dir = repo();
    let project = dir.path().join("project");
    for i in 0..4000 {
        write(&project, &format!("many/{i}.txt"), "start\n");
    }
    git(&project, &["config", "gc.auto", "0"]).unwrap();
    git(&project, &["config", "maintenance.auto", "false"]).unwrap();
    commit(&project);
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "worktree::tests::unchanged::thousands_of_files_take_as_many_git_processes_as_two",
        ])
        .env("HARNESS_UNCHANGED_TEST_ROOT", dir.path())
        .env("GIT_TRACE2_EVENT", dir.path().join("trace.txt"))
        .status()
        .unwrap();
    assert!(status.success());
}

#[test]
fn every_kind_of_name_comes_back_when_the_project_left_it_alone() {
    let dir = repo();
    let project = dir.path().join("project");
    for name in names() {
        write(&project, name, "one\n");
    }
    commit(&project);
    let tree = create(&project, &dir.path().join("w1")).unwrap();
    for name in names() {
        write(&tree.path, name, "builder\n");
    }
    assert!(compared(&tree, &project).is_empty());
    assert_eq!(tree.accept(&project).unwrap().len(), names().len());
    for name in names() {
        assert_eq!(fs::read(project.join(name)).unwrap(), b"builder\n");
    }
}

#[test]
fn a_project_in_a_subfolder_compares_the_same_paths_as_before() {
    let dir = repo();
    let project = dir.path().join("project");
    for name in ["src/a.txt", "src/b.txt", "src/src/a.txt", "src/src/b.txt"] {
        write(&project, name, "one\n");
    }
    commit(&project);
    let tree = create(&project, &dir.path().join("w1")).unwrap();
    write(&tree.path, "src/a.txt", "builder\n");
    write(&tree.path, "src/b.txt", "builder\n");
    write(&project, "src/src/b.txt", "mine\n");
    assert!(compared(&tree, &project).is_empty());
    assert_eq!(compared(&tree, &project.join("src")), ["src/b.txt"]);
}
