use super::*;
use crate::worktree::{git, thread_directory};

struct Desk {
    _dir: tempfile::TempDir,
    home: PathBuf,
    project: PathBuf,
}

fn desk() -> Desk {
    let dir = tempfile::tempdir().unwrap();
    let [home, project] = ["home", "project"].map(|name| dir.path().join(name));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&project).unwrap();
    std::fs::write(project.join(".gitignore"), "target/\nnode_modules/\n.env\n").unwrap();
    git(&project, &["init", "-q"]).unwrap();
    git(&project, &["add", "."]).unwrap();
    commit(&project, "start");
    Desk {
        _dir: dir,
        home,
        project,
    }
}

fn commit(folder: &Path, message: &str) {
    git(
        folder,
        &[
            "-c",
            "user.name=T",
            "-c",
            "user.email=t@localhost",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            message,
        ],
    )
    .unwrap();
}

impl Desk {
    fn copy(&self) -> PathBuf {
        let copy = thread_directory(&self.project, &[&self.project], &self.home, true).unwrap();
        let copy = thread_root(&copy).unwrap().to_path_buf();
        std::fs::create_dir_all(copy.join("target")).unwrap();
        std::fs::write(copy.join("target/out"), [0; 100]).unwrap();
        copy
    }

    fn thread(&self, title: &str, copy: &Path, archived: bool) -> String {
        let store = ThreadStore::new(self.home.join("threads"));
        let project = copy.to_string_lossy().into_owned();
        let id = store
            .create(title, "fake", Some(&project))
            .unwrap()
            .meta()
            .id
            .clone();
        store
            .update_meta(&id, |meta| meta.archived = archived)
            .unwrap();
        id
    }

    fn state(&self, copy: &Path) -> CopyState {
        find_one(&self.home, &copy.to_string_lossy()).unwrap().state
    }

    fn registered(&self) -> usize {
        git(&self.project, &["worktree", "list"])
            .unwrap()
            .lines()
            .count()
            - 1
    }
}

#[test]
fn freeing_space_takes_only_what_can_be_made_again() {
    let desk = desk();
    let [live, clean, edited, committed] = [(); 4].map(|()| desk.copy());
    desk.thread("live", &live, false);
    let gone = desk.thread("clean", &clean, true);
    desk.thread("edited", &edited, true);
    desk.thread("committed", &committed, true);
    std::fs::write(edited.join("notes.txt"), "mine").unwrap();
    std::fs::write(edited.join(".env"), "KEY=1").unwrap();
    commit(&committed, "only here");

    let seen = list(&desk.home).unwrap();
    let taken = |path: &Path| {
        let copy = seen.iter().find(|copy| Path::new(&copy.path) == path);
        let copy = copy.unwrap();
        (copy.state, copy.reclaimable, copy.bytes)
    };
    assert_eq!(taken(&live).0, CopyState::InUse);
    assert_eq!(taken(&live).1, 0);
    assert_eq!(taken(&clean).0, CopyState::Removable);
    assert_eq!(taken(&clean).1, taken(&clean).2);
    assert_eq!(
        (taken(&edited).0, taken(&edited).1),
        (CopyState::Changed, 100)
    );
    assert_eq!(
        changes(&desk.home, &edited.to_string_lossy())
            .unwrap()
            .files,
        ["?? notes.txt", "!! .env"]
    );
    let lost = changes(&desk.home, &committed.to_string_lossy()).unwrap();
    assert!(lost.files.is_empty() && lost.commits[0].ends_with("only here"));
    let used = crate::storage::usage(&desk.home, &[]).unwrap();
    let row = used.archived.iter().find(|row| row.id == gone).unwrap();
    assert!(row.bytes > taken(&clean).2, "the copy counts");

    assert!(retire_archived(&desk.home, true).unwrap().is_empty());
    assert!(delete_retired(&desk.home).unwrap().is_empty());
    assert!(!clean.exists());
    assert!(live.join("target/out").exists());
    for copy in [&edited, &committed] {
        assert!(copy.exists() && !copy.join("target").exists());
        assert_eq!(desk.state(copy), CopyState::Changed);
    }
    assert!(edited.join("notes.txt").exists() && edited.join(".env").exists());
    assert_eq!(desk.registered(), 3);
    assert_eq!(roots(&desk.home, &[]).len(), 3);
}

#[test]
fn an_ignored_file_alone_protects_the_copy_but_builds_can_still_go() {
    let desk = desk();
    let copy = desk.copy();
    let id = desk.thread("local settings", &copy, true);
    std::fs::write(copy.join(".env"), "mine").unwrap();
    assert_eq!(desk.state(&copy), CopyState::Changed);
    assert_eq!(unsaved(&desk.home).unwrap().len(), 1);
    assert!(!release::release_thread_copy(&copy).unwrap());
    retire_for(&desk.home, &id).unwrap();
    sweep(&desk.home);
    assert!(copy.join("target/out").exists());

    retire_archived(&desk.home, true).unwrap();
    delete_retired(&desk.home).unwrap();
    assert!(!copy.join("target").exists());
    assert_eq!(std::fs::read_to_string(copy.join(".env")).unwrap(), "mine");
}

#[test]
fn a_build_name_alone_does_not_make_a_directory_disposable() {
    let desk = desk();
    std::fs::write(desk.project.join(".gitignore"), ".env\n").unwrap();
    git(&desk.project, &["add", ".gitignore"]).unwrap();
    commit(&desk.project, "track target");
    let copy = desk.copy();
    desk.thread("personal files", &copy, true);
    std::fs::rename(copy.join("target/out"), copy.join("target/.env")).unwrap();
    retire_archived(&desk.home, true).unwrap();
    delete_retired(&desk.home).unwrap();
    assert!(copy.join("target/.env").exists());
}

#[test]
fn a_start_finishes_an_interrupted_removal_and_keeps_build_output_of_changed_copies() {
    let desk = desk();
    let [stopped, edited] = [(); 2].map(|()| desk.copy());
    desk.thread("stopped", &stopped, true);
    desk.thread("edited", &edited, true);
    std::fs::write(edited.join("notes.txt"), "mine").unwrap();
    let retired = release::retire(&stopped).unwrap();
    std::fs::remove_file(retired.join(".git")).unwrap();
    assert_eq!(desk.state(&retired), CopyState::Leftover);
    sweep(&desk.home);
    assert!(!retired.exists() && !stopped.exists());
    assert!(edited.join("target/out").exists());
    assert_eq!(desk.registered(), 1);
}

/// Git for Windows stops at 260 characters and leaves half the copy behind.
#[test]
fn a_copy_with_very_long_paths_goes_completely() {
    let desk = desk();
    let copy = desk.copy();
    desk.thread("deep", &copy, true);
    let mut deep = copy.join("node_modules");
    while deep.as_os_str().len() < 400 {
        deep.push("a-rather-long-package-folder-name");
    }
    std::fs::create_dir_all(&deep).unwrap();
    std::fs::write(deep.join("index.js"), "x").unwrap();
    sweep(&desk.home);
    assert!(!copy.exists());
    assert!(roots(&desk.home, &[]).is_empty());
    assert_eq!(desk.registered(), 0);
}

#[test]
fn a_folder_git_lost_waits_for_the_user() {
    let desk = desk();
    let copy = desk.copy();
    let id = desk.thread("lost", &copy, true);
    std::fs::remove_file(copy.join(".git")).unwrap();
    // A repository further up must not answer for the copy.
    git(&desk.home, &["init", "-q"]).unwrap();
    assert_eq!(desk.state(&copy), CopyState::Unknown);
    assert_eq!(list(&desk.home).unwrap()[0].reclaimable, 0);
    sweep(&desk.home);
    retire_archived(&desk.home, true).unwrap();
    retire_for(&desk.home, &id).unwrap();
    assert!(copy.exists());
    retire_chosen(&desk.home, &copy.to_string_lossy()).unwrap();
    delete_retired(&desk.home).unwrap();
    assert!(roots(&desk.home, &[]).is_empty());
}

#[test]
fn a_chosen_copy_goes_with_its_changes_but_never_while_in_use() {
    let desk = desk();
    let [shared, draft] = [(); 2].map(|()| desk.copy());
    let path = shared.to_string_lossy();
    let live = desk.thread("live", &shared, false);
    let old = desk.thread("old", &shared, true);
    assert!(retire_chosen(&desk.home, &path).is_err());
    retire_for(&desk.home, &old).unwrap();
    assert!(shared.exists(), "the other thread still works here");
    assert!(retire_chosen(&desk.home, &draft.to_string_lossy()).is_err());
    assert!(retire_chosen(&desk.home, &desk.project.to_string_lossy()).is_err());

    std::fs::write(shared.join("notes.txt"), "mine").unwrap();
    ThreadStore::new(desk.home.join("threads"))
        .update_meta(&live, |meta| meta.archived = true)
        .unwrap();
    git(&desk.project, &["worktree", "lock", &path]).unwrap();
    assert!(retire_chosen(&desk.home, &path).is_err());
    assert!(shared.join("notes.txt").exists());
    git(&desk.project, &["worktree", "unlock", &path]).unwrap();
    retire_chosen(&desk.home, &path).unwrap();
    delete_retired(&desk.home).unwrap();
    assert!(!shared.exists() && draft.exists());
    assert_eq!(desk.registered(), 1);
}
