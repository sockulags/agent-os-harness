use super::*;
use crate::worktree::git;

struct Repo {
    _temp: tempfile::TempDir,
    root: PathBuf,
    store: ThreadStore,
    id: String,
}

fn save(root: &Path, message: &str) -> String {
    git(root, &["add", "-A"]).unwrap();
    let user = ["-c", "user.name=H", "-c", "user.email=h@localhost"];
    git(root, &[&user[..], &["commit", "-qm", message]].concat()).unwrap();
    git(root, &["rev-parse", "HEAD"]).unwrap().trim().to_owned()
}

fn repo() -> Repo {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    fs::create_dir(&root).unwrap();
    git(&root, &["init", "-q"]).unwrap();
    git(&root, &["config", "core.autocrlf", "false"]).unwrap();
    fs::write(root.join("a.txt"), "one\ntwo\nthree\n").unwrap();
    fs::write(root.join("gone.txt"), "old\n").unwrap();
    save(&root, "start");
    let store = ThreadStore::new(temp.path().join("threads"));
    let thread = store.create("Review", "test", root.to_str()).unwrap();
    let id = thread.meta().id.clone();
    Repo {
        _temp: temp,
        root,
        store,
        id,
    }
}

impl Repo {
    fn list(&self, base: Option<&str>) -> ChangeList {
        thread_changes(&self.store, &self.id, None, base).unwrap()
    }

    fn patch(&self, base: &str, path: &str, seen: Option<&str>) -> FilePatch {
        file_patch(&self.store, &self.id, base, path, seen).unwrap()
    }
}

#[test]
fn every_kind_of_change_is_listed_and_can_be_read_without_touching_the_index() {
    let repo = repo();
    fs::write(repo.root.join("a.txt"), "one\n2\nthree\n").unwrap();
    fs::write(repo.root.join("new å [1].txt"), "x\ny\n").unwrap();
    fs::write(repo.root.join("pic.bin"), b"\0\x01").unwrap();
    fs::remove_file(repo.root.join("gone.txt")).unwrap();
    let list = repo.list(None);
    let rows: Vec<_> = list
        .files
        .iter()
        .map(|f| (f.path.as_str(), f.kind, f.added, f.removed))
        .collect();
    assert_eq!(
        rows,
        [
            ("a.txt", FileChange::Edited, 1, 1),
            ("gone.txt", FileChange::Deleted, 0, 1),
            ("new å [1].txt", FileChange::Added, 2, 0),
            ("pic.bin", FileChange::Binary, 0, 0),
        ]
    );
    assert!(list.uncommitted && list.whole);
    assert!(list.files[0].stamp.is_some() && list.files[1].stamp.is_none());
    let read = |path| repo.patch(&list.base, path, None).patch;
    assert_eq!(read("a.txt"), "@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n");
    assert_eq!(read("new å [1].txt"), "@@ -0,0 +1,2 @@\n+x\n+y\n");
    assert_eq!(read("gone.txt"), "@@ -1 +0,0 @@\n-old\n");
    assert_eq!(read("pic.bin"), "");
    let staged = git(&repo.root, &["diff", "--cached", "--name-only"]).unwrap();
    assert_eq!(staged, "");
}

#[test]
fn a_later_round_shows_only_what_is_new_and_survives_a_commit() {
    let repo = repo();
    fs::write(repo.root.join("a.txt"), "one\n2\nthree\n").unwrap();
    let first = repo.list(None);
    let seen = first.files[0].stamp.clone().unwrap();
    keep_seen(&repo.store, &repo.id, &first.base, "a.txt", &seen).unwrap();
    fs::write(repo.root.join("a.txt"), "one\n2\n3\n").unwrap();
    let late = keep_seen(&repo.store, &repo.id, &first.base, "a.txt", &seen);
    assert!(late.unwrap_err().contains("changed while you looked"));
    save(&repo.root, "the agent commits");

    // Without the review's own base the committed change would be gone from the list.
    assert!(repo.list(None).files.is_empty());
    let second = repo.list(Some(&first.base));
    assert_eq!(second.base, first.base);
    assert!(!second.uncommitted);
    assert_ne!(second.head, first.head);
    assert_ne!(second.files[0].stamp.as_deref(), Some(seen.as_str()));
    let new = repo.patch(&first.base, "a.txt", Some(&seen));
    assert!(new.since);
    assert!(new.patch.contains("-three\n+3") && !new.patch.contains("-two"));
    // Contents Git no longer has: the whole change, and it says so.
    let whole = repo.patch(&first.base, "a.txt", Some(&"a".repeat(40)));
    assert!(!whole.since && whole.patch.contains("-two"));
}

#[test]
fn a_threads_own_copy_starts_where_its_branch_left_main() {
    let repo = repo();
    let start = repo.list(None).head;
    git(
        &repo.root,
        &["update-ref", "refs/remotes/origin/main", &start],
    )
    .unwrap();
    git(
        &repo.root,
        &[
            "symbolic-ref",
            "refs/remotes/origin/HEAD",
            "refs/remotes/origin/main",
        ],
    )
    .unwrap();
    let copy = repo._temp.path().join("copy");
    git(
        &repo.root,
        &["worktree", "add", "-q", "--detach", copy.to_str().unwrap()],
    )
    .unwrap();
    let thread = repo.store.create("Copy", "test", copy.to_str()).unwrap();
    fs::write(copy.join("a.txt"), "changed\n").unwrap();
    let head = save(&copy, "work");
    let list = thread_changes(&repo.store, &thread.meta().id, None, None).unwrap();
    assert_eq!((list.base, list.head), (start, head));
    assert_eq!(list.files.len(), 1);
}

#[test]
fn a_change_to_the_projects_own_settings_is_never_hidden() {
    let repo = repo();
    let own = repo.root.join(".harness");
    fs::create_dir(&own).unwrap();
    fs::write(own.join("settings.json"), "{}\n").unwrap();
    let base = repo.list(None).base;
    assert!(repo.list(None).files.is_empty() && !repo.list(None).uncommitted);
    save(&repo.root, "settings");
    fs::write(own.join("settings.json"), "{\"gate\":{}}\n").unwrap();
    let list = repo.list(Some(&base));
    assert_eq!(list.files[0].path, ".harness/settings.json");
    assert!(list.uncommitted);
    let patch = repo.patch(&base, ".harness/settings.json", None).patch;
    assert!(patch.contains("gate"));
}

#[test]
fn a_project_folder_says_when_the_repository_changed_outside_it() {
    let repo = repo();
    let folder = repo.root.join("app");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("in.txt"), "1\n").unwrap();
    save(&repo.root, "app");
    let thread = repo.store.create("App", "test", folder.to_str()).unwrap();
    let list = || thread_changes(&repo.store, &thread.meta().id, None, None).unwrap();
    fs::write(folder.join("in.txt"), "2\n").unwrap();
    assert!(list().whole);
    assert_eq!(list().files[0].path, "in.txt");
    fs::write(repo.root.join("a.txt"), "outside\n").unwrap();
    assert!(!list().whole);
    assert_eq!(list().files.len(), 1);
}

#[test]
fn only_a_changed_file_of_the_project_can_be_read() {
    let repo = repo();
    fs::write(repo._temp.path().join("secret.txt"), "secret").unwrap();
    let base = repo.list(None).base;
    for path in ["../secret.txt", "a.txt", "", "--output=x"] {
        assert!(file_patch(&repo.store, &repo.id, &base, path, None).is_err());
        assert!(keep_seen(&repo.store, &repo.id, &base, path, "").is_err());
    }
    assert!(file_patch(&repo.store, &repo.id, "--output=x", "a.txt", None).is_err());
}

#[cfg(unix)]
#[test]
fn a_link_is_never_followed() {
    let repo = repo();
    let secret = repo._temp.path().join("secret.txt");
    fs::write(&secret, "secret").unwrap();
    std::os::unix::fs::symlink(&secret, repo.root.join("link")).unwrap();
    let list = repo.list(None);
    assert_eq!(list.files[0].kind, FileChange::Binary);
    assert_eq!(list.files[0].stamp, None);
    assert_eq!(repo.patch(&list.base, "link", None).patch, "");
}
