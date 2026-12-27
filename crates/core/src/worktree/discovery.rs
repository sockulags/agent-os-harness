//! Only simultaneous probes of the same canonical source can share a Git
//! process. Never keep a root, HEAD, settings or a worktree between starts.
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex, OnceLock},
};

type Probe = OnceLock<Option<PathBuf>>;
type Pending = Mutex<HashMap<PathBuf, Arc<Probe>>>;

pub(super) fn top(project: &Path, canonical: &Path) -> Option<PathBuf> {
    static PENDING: LazyLock<Pending> = LazyLock::new(Default::default);
    query(&PENDING, canonical, || {
        super::command::checkout_git(project, &["rev-parse", "--show-toplevel"])
            .ok()
            .map(|s| PathBuf::from(s.trim_end()))
    })
}

fn query(pending: &Pending, key: &Path, read: impl FnOnce() -> Option<PathBuf>) -> Option<PathBuf> {
    let lock = || {
        pending
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    };
    let probe = lock().entry(key.to_owned()).or_default().clone();
    let root = probe.get_or_init(|| {
        let result = read();
        // Remove this entry before another reservation can observe a
        // completed probe. Current waiters already hold their own Arc.
        lock().remove(key);
        result
    });
    root.clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    const LIMIT: Duration = Duration::from_secs(5);

    #[test]
    fn concurrent_discovery_shares_only_in_flight_work() {
        let pending = Pending::default();
        let source = Path::new("shared");
        let (started, reading) = mpsc::channel();
        let (done, release) = mpsc::channel();
        std::thread::scope(|s| {
            let local = &pending;
            let first = s.spawn(move || {
                query(local, source, || {
                    started.send(()).unwrap();
                    release.recv_timeout(LIMIT).unwrap();
                    Some("one".into())
                })
            });
            reading.recv_timeout(LIMIT).unwrap();
            let second = s.spawn(|| query(&pending, source, || panic!("repeated discovery")));
            let start = Instant::now();
            while Arc::strong_count(&pending.lock().unwrap()[source]) < 3 {
                assert!(
                    start.elapsed() < LIMIT,
                    "second query did not share the probe"
                );
                std::thread::yield_now();
            }
            assert_eq!(query(&pending, Path::new("different"), || None), None);
            done.send(()).unwrap();
            for handle in [first, second] {
                assert_eq!(handle.join().unwrap(), Some("one".into()));
            }
        });
        assert!(pending.lock().unwrap().is_empty());
        assert_eq!(query(&pending, source, || None), None);
        assert_eq!(
            query(&pending, source, || Some("two".into())),
            Some("two".into())
        );
    }
}
