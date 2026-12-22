//! Harness's own log. Release builds have no console, so problems also go to
//! `<Harness home>/logs/harness.log`. It holds reasons and paths, never prompts or replies.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

const NAME: &str = "harness.log";
const OLDER: &str = "harness.1.log";
/// The file moves aside at this size, so the two never take more than twice as much.
const MAX_BYTES: u64 = 1024 * 1024;

static FOLDER: OnceLock<PathBuf> = OnceLock::new();
static WRITE: Mutex<()> = Mutex::new(());

pub fn folder(home: &Path) -> PathBuf {
    home.join("logs")
}

/// From here on `note` also writes to the log under this home.
pub fn start(home: &Path) {
    let _ = FOLDER.set(folder(home));
}

/// One problem worth finding again. It never fails: the log must not stop the work.
pub fn note(message: impl AsRef<str>) {
    let message = message.as_ref();
    eprintln!("{message}");
    if let Some(folder) = FOLDER.get() {
        let _ = append(folder, message, MAX_BYTES);
    }
}

fn append(folder: &Path, message: &str, max: u64) -> std::io::Result<()> {
    let _write = WRITE.lock().unwrap_or_else(PoisonError::into_inner);
    std::fs::create_dir_all(folder)?;
    let path = folder.join(NAME);
    if std::fs::metadata(&path).is_ok_and(|file| file.len() >= max) {
        std::fs::rename(&path, folder.join(OLDER))?;
    }
    let line = message.replace('\r', "").replace('\n', "\n    ");
    std::fs::File::options()
        .create(true)
        .append(true)
        .open(&path)?
        .write_all(format!("{} {line}\n", crate::clock::now_utc()).as_bytes())
}

/// The end of the log, starting at a whole line.
pub fn tail(home: &Path, bytes: u64) -> String {
    let read = || -> std::io::Result<String> {
        let mut file = std::fs::File::open(folder(home).join(NAME))?;
        let start = file.metadata()?.len().saturating_sub(bytes);
        file.seek(SeekFrom::Start(start))?;
        let mut text = Vec::new();
        file.read_to_end(&mut text)?;
        let text = String::from_utf8_lossy(&text);
        Ok(match text.split_once('\n') {
            Some((_, rest)) if start > 0 => rest.to_owned(),
            _ => text.into_owned(),
        })
    };
    read().unwrap_or_default()
}

#[test]
fn the_log_turns_over_and_its_tail_starts_at_a_whole_line() {
    let home = tempfile::tempdir().unwrap();
    assert_eq!(tail(home.path(), 100), "");
    let logs = folder(home.path());
    append(&logs, "first\nmore", 60).unwrap();
    append(&logs, "second", 60).unwrap();
    assert!(tail(home.path(), 1000).contains("first\n    more\n"));
    let end = tail(home.path(), 40);
    assert!(end.ends_with("second\n") && !end.contains("first"), "{end}");
    append(&logs, "third", 60).unwrap();
    assert!(tail(home.path(), 1000).ends_with("third\n"));
    assert!(!tail(home.path(), 1000).contains("first"));
    assert!(
        std::fs::read_to_string(logs.join(OLDER))
            .unwrap()
            .contains("first")
    );
}
