//! Git reads every working copy of a repository before it makes a new one. A copy that another
//! agent starts at the same moment may be half registered, and Git then gives up. Nothing has been
//! made yet, so it is safe to try again once the other one is there.
use std::path::Path;
use std::time::Duration;

const TRIES: u32 = 20;
const PAUSE: Duration = Duration::from_millis(10);

pub(super) fn beside_others(
    root: &Path,
    target: &Path,
    add: impl Fn() -> Result<String, String>,
) -> Result<String, String> {
    let mut added = add();
    for _ in 0..TRIES {
        match &added {
            Err(error) if half_registered(error) => {}
            _ => break,
        }
        if added
            .as_ref()
            .is_err_and(|error| ready(root, target, error))
        {
            added = add();
        } else {
            std::thread::sleep(PAUSE);
        }
    }
    added
}

fn peer(error: &str) -> Option<(&str, &str)> {
    let (_, failure) = error.split_once(" failed: fatal: failed to read ")?;
    let (peer, reason) = failure.split_once("/commondir: ")?;
    let name = peer.rsplit_once("/worktrees/")?.1;
    let ours = |id: &str, parts: usize| {
        id.split('-').count() == parts
            && id
                .split('-')
                .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_hexdigit()))
    };
    let known = name.strip_prefix("thread-").is_some_and(|id| ours(id, 3))
        || name.strip_prefix('w').is_some_and(|id| ours(id, 1));
    // An error number that was never set reads "No error" or "Success".
    let early = matches!(
        reason,
        "No error" | "Success" | "No such file or directory" | "Permission denied"
    );
    (known && early).then_some((peer, name))
}

fn half_registered(error: &str) -> bool {
    peer(error).is_some()
}

/// The other copy is finished and ours has not begun.
fn ready(root: &Path, target: &Path, error: &str) -> bool {
    let (Some((peer, name)), Some(own)) = (peer(error), target.file_name()) else {
        return false;
    };
    let peer = root.join(peer);
    // A thread's copy has a name of its own. Builders in different threads share theirs.
    let begun = own.to_string_lossy().starts_with("thread-")
        && !matches!(peer.with_file_name(own).try_exists(), Ok(false));
    !begun
        && !(own == name && own.to_string_lossy().starts_with("thread-"))
        && matches!(target.try_exists(), Ok(false))
        && std::fs::read_to_string(peer.join("commondir")).is_ok_and(|s| s.trim() == "../..")
}

#[test]
fn sibling_recovery_requires_a_finished_peer_and_an_unstarted_checkout() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let entries = root.join(".git/worktrees");
    let peer = entries.join("thread-aba-12-1");
    let target = root.join("thread-aba-12-2");
    let error = "git worktree add failed: fatal: failed to read .git/worktrees/thread-aba-12-1/commondir: No error";
    let recover = |e: &str| ready(root, &target, e);
    std::fs::create_dir_all(&peer).unwrap();
    assert!(!recover(error));
    std::fs::write(peer.join("commondir"), "../..\n").unwrap();
    assert!(recover(error));
    assert!(!recover(
        "git worktree add failed: fatal: invalid reference: HEAD"
    ));
    assert!(!recover(&error.replace("No error", "Input/output error")));
    assert!(!recover(&error.replace("aba", "../aba")));
    assert!(!ready(root, &root.join("thread-aba-12-1"), error));
    std::fs::create_dir(entries.join("thread-aba-12-2")).unwrap();
    assert!(!recover(error));
    let created = root.join("thread-aba-12-3");
    std::fs::create_dir(&created).unwrap();
    assert!(!ready(root, &created, error));
}

#[test]
fn builders_that_start_together_wait_for_each_other() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let peer = root.join(".git/worktrees/w1");
    std::fs::create_dir_all(&peer).unwrap();
    let error =
        "git worktree add failed: fatal: failed to read .git/worktrees/w1/commondir: Success";
    let tries = std::cell::Cell::new(0);
    let added = beside_others(root, &root.join("copies/w2"), || {
        tries.set(tries.get() + 1);
        if tries.get() < 3 {
            std::fs::write(peer.join("commondir"), "../..\n").unwrap();
            return Err(error.into());
        }
        Ok("made".into())
    });
    assert_eq!((added.as_deref(), tries.get()), (Ok("made"), 3));

    tries.set(0);
    let other = "git worktree add failed: fatal: invalid reference: HEAD";
    let added = beside_others(root, &root.join("copies/w2"), || {
        tries.set(tries.get() + 1);
        Err(other.into())
    });
    assert_eq!((added.unwrap_err().as_str(), tries.get()), (other, 1));
}
