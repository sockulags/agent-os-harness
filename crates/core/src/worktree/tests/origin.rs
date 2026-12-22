use super::*;

#[test]
fn a_copy_names_the_project_it_came_from_also_through_another_copy() {
    let repo = repo();
    let home = tempfile::tempdir().unwrap();
    let project = repo.path().join("project");
    let src = project.join("src");
    let same = |found: Option<PathBuf>, expected: &Path| {
        let found = found.unwrap();
        assert_eq!(
            found.canonicalize().unwrap(),
            expected.canonicalize().unwrap()
        );
        if cfg!(windows) {
            assert!(!found.to_string_lossy().contains('/'));
        }
    };
    let copy = thread_directory(&src, &[&project], home.path(), true).unwrap();
    same(thread_origin(&copy), &src);
    let root = thread_root(&copy).unwrap();
    let second = thread_directory(root, &[root], home.path(), true).unwrap();
    same(thread_origin(&second), &project);
    assert_eq!(thread_origin(&project), None);
}

#[test]
fn a_copy_without_a_readable_link_has_no_origin() {
    let home = tempfile::tempdir().unwrap();
    let copy = home.path().join("thread-worktrees").join("thread-1");
    std::fs::create_dir_all(&copy).unwrap();
    assert_eq!(thread_origin(&copy), None);
    std::fs::write(copy.join(".git"), "gitdir: elsewhere\n").unwrap();
    assert_eq!(thread_origin(&copy), None);
}
