//! Threads and their append-only ledgers under `<Harness home>/threads/<id>/`.
//!
//! `ledger.jsonl` holds one `LedgerEntry` per line and is only ever appended to. `meta.json`
//! describes the thread and is replaced whole.

use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use harness_contracts::{
    LedgerEntry, LevelFallback, RunState, ThreadChoice, ThreadEvent, ThreadMeta,
};

use crate::clock;

const LEDGER: &str = "ledger.jsonl";
const META: &str = "meta.json";
const RUN: &str = "run.json";

#[derive(Debug, thiserror::Error)]
pub enum LedgerError {
    #[error("{path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("{path} line {line} is not a ledger entry: {message}")]
    Corrupt {
        path: PathBuf,
        line: usize,
        message: String,
    },
    #[error("no thread {0}")]
    NoThread(String),
}

fn io(path: &Path) -> impl FnOnce(std::io::Error) -> LedgerError + '_ {
    move |source| LedgerError::Io {
        path: path.to_path_buf(),
        source,
    }
}

pub struct ThreadStore {
    root: PathBuf,
}

impl ThreadStore {
    /// `root` is usually `<Harness home>/threads`.
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn open(&self, id: &str) -> Result<Thread, LedgerError> {
        let dir = self.path_for(id)?;
        let meta = read_meta(&dir).map_err(|error| match error {
            LedgerError::Io { source, .. } if source.kind() == std::io::ErrorKind::NotFound => {
                LedgerError::NoThread(id.to_owned())
            }
            other => other,
        })?;
        Thread::open_dir(dir, meta)
    }

    /// Spec 61: renames, pins or archives a thread. The file is read again first, so a
    /// session that holds the thread open keeps its own changes and this one.
    pub fn update_meta(
        &self,
        id: &str,
        change: impl FnOnce(&mut ThreadMeta),
    ) -> Result<ThreadMeta, LedgerError> {
        let dir = self.thread_dir(id)?;
        let _change = meta_lock();
        let mut meta = read_meta(&dir)?;
        change(&mut meta);
        write_meta(&dir, &meta)?;
        Ok(meta)
    }

    /// One thread's metadata as the file says now.
    pub fn meta(&self, id: &str) -> Result<ThreadMeta, LedgerError> {
        read_meta(&self.thread_dir(id)?)
    }

    /// The ledger's lines of one thread, for its sidebar row.
    pub fn entries(&self, id: &str) -> Result<Vec<LedgerEntry>, LedgerError> {
        read_entries(&self.thread_dir(id)?.join(LEDGER))
    }

    /// Read only what arrived after a previous ledger_len observation.
    pub(crate) fn since(&self, id: &str, offset: u64) -> Result<Vec<LedgerEntry>, LedgerError> {
        read_from(&self.thread_dir(id)?.join(LEDGER), offset, false)
    }

    pub(crate) fn input_after(
        &self,
        id: &str,
        offset: u64,
    ) -> Result<Option<LedgerEntry>, LedgerError> {
        Ok(read_from(&self.thread_dir(id)?.join(LEDGER), offset, true)?.pop())
    }

    /// Read without opening the log for append or repairing a writer's partial line.
    pub fn run_state(&self, id: &str) -> Result<Option<RunState>, LedgerError> {
        read_run(&self.thread_dir(id)?)
    }

    /// The ledger's size in bytes; it only grows, so a cached row is current while it holds.
    pub fn ledger_len(&self, id: &str) -> Result<u64, LedgerError> {
        let path = self.thread_dir(id)?.join(LEDGER);
        match std::fs::metadata(&path) {
            Ok(metadata) => Ok(metadata.len()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(0),
            Err(error) => Err(io(&path)(error)),
        }
    }

    fn path_for(&self, id: &str) -> Result<PathBuf, LedgerError> {
        // Ids are generated here; anything with a separator is not one of ours.
        if id.is_empty() || id.contains(['/', '\\', '.']) {
            return Err(LedgerError::NoThread(id.to_owned()));
        }
        Ok(self.root.join(id))
    }

    fn thread_dir(&self, id: &str) -> Result<PathBuf, LedgerError> {
        let dir = self.path_for(id)?;
        if !dir.join(META).is_file() {
            return Err(LedgerError::NoThread(id.to_owned()));
        }
        Ok(dir)
    }

    /// Every thread, newest first. A folder without readable metadata is skipped.
    pub fn list(&self) -> Result<Vec<ThreadMeta>, LedgerError> {
        let mut threads: Vec<_> = self.scan()?.collect();
        threads.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
        Ok(threads)
    }

    /// Unordered scan for admission. Stop opening metadata files as soon as the
    /// caller knows it needs an isolated checkout. The sidebar still uses list().
    pub fn scan(&self) -> Result<impl Iterator<Item = ThreadMeta>, LedgerError> {
        let entries = match std::fs::read_dir(&self.root) {
            Ok(entries) => Some(entries),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(io(&self.root)(error)),
        };
        Ok(entries
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .filter_map(|entry| match read_meta(&entry.path()) {
                Ok(meta) => Some(meta),
                Err(error) => {
                    unreadable(&error);
                    None
                }
            }))
    }
}

/// Says once per thread that its damaged metadata keeps it out of the list.
fn unreadable(error: &LedgerError) {
    static SAID: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());
    let LedgerError::Corrupt { path, .. } = error else {
        return;
    };
    let mut said = SAID
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if !said.contains(path) {
        said.push(path.clone());
        crate::log::note(format!("A thread is not shown: {error}"));
    }
}

mod create;
mod follow;
mod mark;
mod search;
pub use follow::Followed;
pub use mark::LedgerMark;

fn new_id(created_at: &str) -> String {
    let stamp: String = created_at[..19]
        .chars()
        .filter(char::is_ascii_digit)
        .collect();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.subsec_nanos());
    format!(
        "t{stamp}-{:05x}{:03x}",
        nanos & 0xfffff,
        std::process::id() & 0xfff
    )
}

fn read_meta(dir: &Path) -> Result<ThreadMeta, LedgerError> {
    let path = dir.join(META);
    let text = std::fs::read_to_string(&path).map_err(io(&path))?;
    // Never reuse an old read-only session as a write-enabled chat.
    #[derive(serde::Deserialize)]
    struct Stored {
        mode: Option<String>,
        #[serde(flatten)]
        meta: ThreadMeta,
    }
    let Stored { mode, mut meta } =
        serde_json::from_str(&text).map_err(|error| LedgerError::Corrupt {
            path,
            line: 1,
            message: error.to_string(),
        })?;
    if mode.as_deref().is_some_and(|m| m != "work") {
        meta.session_id = None;
        meta.trust = harness_contracts::Trust::Ask;
    }
    Ok(meta)
}

/// A change reads the metadata and writes it back; two at once would lose one of them.
fn meta_lock() -> std::sync::MutexGuard<'static, ()> {
    static CHANGE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    CHANGE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn write_meta(dir: &Path, meta: &ThreadMeta) -> Result<(), LedgerError> {
    write_json(dir, META, meta)
}

/// Replaces the file whole, so a crash leaves the old one or the new one.
fn write_json(dir: &Path, name: &str, value: &impl serde::Serialize) -> Result<(), LedgerError> {
    let path = dir.join(name);
    let json = serde_json::to_string_pretty(value).map_err(|error| LedgerError::Corrupt {
        path: path.clone(),
        line: 1,
        message: error.to_string(),
    })?;
    // The run's state is saved often and follows from the ledger. The metadata does not.
    crate::atomic::replace(&path, (json + "\n").as_bytes(), name == META).map_err(io(&path))
}

pub struct Thread {
    dir: PathBuf,
    meta: ThreadMeta,
    file: File,
    next_seq: u64,
    /// A write failed halfway, such as on a full disk.
    torn: bool,
}

impl Thread {
    fn open_dir(dir: PathBuf, meta: ThreadMeta) -> Result<Self, LedgerError> {
        let path = dir.join(LEDGER);
        drop_torn_tail(&path)?;
        let file = OpenOptions::new()
            .append(true)
            .open(&path)
            .map_err(io(&path))?;
        let next_seq = read_entries(&path)?.last().map_or(1, |entry| entry.seq + 1);
        Ok(Self {
            dir,
            meta,
            file,
            next_seq,
            torn: false,
        })
    }

    pub fn meta(&self) -> &ThreadMeta {
        &self.meta
    }

    pub(crate) fn next_seq(&self) -> u64 {
        self.next_seq
    }

    /// The gate's state for this thread's run, saved so a restart continues it.
    pub fn save_run_state(&self, state: &RunState) -> Result<(), LedgerError> {
        write_json(&self.dir, RUN, state)
    }

    pub fn run_state(&self) -> Result<Option<RunState>, LedgerError> {
        read_run(&self.dir)
    }

    /// Spec 46, 47: the model, thought level and trust level the user picked for the thread.
    pub fn set_choice(&mut self, choice: ThreadChoice) -> Result<(), LedgerError> {
        self.change_meta(|meta| meta.choose(choice))
    }

    /// Remembers whether the live session could take the thought level.
    pub(crate) fn set_level_fallback(
        &mut self,
        fallback: Option<LevelFallback>,
    ) -> Result<(), LedgerError> {
        if self.meta.level_fallback == fallback {
            return Ok(());
        }
        self.change_meta(|meta| meta.level_fallback = fallback)
    }

    pub(crate) fn confirm_main_model(
        &mut self,
        id: String,
        name: String,
    ) -> Result<(), LedgerError> {
        if self.meta.model.as_ref() == Some(&id)
            && self.meta.confirmed_model_name.as_ref() == Some(&name)
        {
            return Ok(());
        }
        self.change_meta(|meta| {
            meta.model = Some(id);
            meta.confirmed_model_name = Some(name);
        })
    }

    pub fn set_session(&mut self, session_id: &str) -> Result<(), LedgerError> {
        self.change_meta(|meta| meta.session_id = Some(session_id.to_owned()))
    }

    /// Spec 73: the next turn starts a new session rather than loading this one.
    pub fn forget_session(&mut self) -> Result<(), LedgerError> {
        self.change_meta(|meta| meta.session_id = None)
    }

    /// Reads the file again before writing, so a rename or pin from the sidebar is kept.
    fn change_meta(&mut self, change: impl FnOnce(&mut ThreadMeta)) -> Result<(), LedgerError> {
        let _change = meta_lock();
        let mut meta = read_meta(&self.dir)?;
        change(&mut meta);
        write_meta(&self.dir, &meta)?;
        self.meta = meta;
        Ok(())
    }

    /// Writes the event as the next line and flushes it to disk before returning.
    pub fn append(&mut self, event: ThreadEvent) -> Result<LedgerEntry, LedgerError> {
        self.append_from(None, event)
    }

    /// Appends an event from a worker's session, or from the main agent and Harness for `None`.
    pub fn append_from(
        &mut self,
        worker: Option<&str>,
        event: ThreadEvent,
    ) -> Result<LedgerEntry, LedgerError> {
        let path = self.dir.join(LEDGER);
        let entry = LedgerEntry {
            seq: self.next_seq,
            at: clock::now_utc(),
            worker: worker.map(str::to_owned),
            event,
        };
        let mut line = serde_json::to_string(&entry).map_err(|error| LedgerError::Corrupt {
            path: path.clone(),
            line: 0,
            message: error.to_string(),
        })?;
        line.push('\n');
        // Half a line in the middle would make the whole thread unreadable.
        if self.torn {
            drop_torn_tail(&path)?;
        }
        self.torn = true;
        self.file.write_all(line.as_bytes()).map_err(io(&path))?;
        self.torn = false;
        self.next_seq += 1;
        self.file.sync_data().map_err(io(&path))?;
        Ok(entry)
    }

    /// Every entry, in the order written.
    pub fn replay(&self) -> Result<Vec<LedgerEntry>, LedgerError> {
        read_entries(&self.dir.join(LEDGER))
    }
}

/// A crash or a full disk while writing can leave a last line without its newline; drop it so the next append
/// starts on a line of its own.
fn drop_torn_tail(path: &Path) -> Result<(), LedgerError> {
    // Windows refuses to truncate through an append-only handle, so the repair gets its own.
    let mut file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)
        .map_err(io(path))?;
    let length = file.metadata().map_err(io(path))?.len();
    if length == 0 {
        return Ok(());
    }
    let mut contents = Vec::new();
    file.seek(SeekFrom::Start(0)).map_err(io(path))?;
    file.read_to_end(&mut contents).map_err(io(path))?;
    if contents.ends_with(b"\n") {
        return Ok(());
    }
    let keep = contents
        .iter()
        .rposition(|byte| *byte == b'\n')
        .map_or(0, |index| index + 1);
    file.set_len(keep as u64).map_err(io(path))
}

fn read_run(dir: &Path) -> Result<Option<RunState>, LedgerError> {
    let path = dir.join(RUN);
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text)
            .map(Some)
            .map_err(|error| LedgerError::Corrupt {
                path,
                line: 1,
                message: error.to_string(),
            }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(io(&path)(error)),
    }
}

fn read_entries(path: &Path) -> Result<Vec<LedgerEntry>, LedgerError> {
    read_from(path, 0, false)
}

fn read_from(path: &Path, offset: u64, first_input: bool) -> Result<Vec<LedgerEntry>, LedgerError> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(io(path)(error)),
    };
    if offset > 0 {
        file.seek(SeekFrom::Start(offset)).map_err(io(path))?;
    }
    let mut reader = BufReader::new(file);
    let mut entries = Vec::new();
    let mut bytes = Vec::new();
    for line in 1.. {
        bytes.clear();
        reader.read_until(b'\n', &mut bytes).map_err(io(path))?;
        // A writer may still be completing a line, even in the middle of a UTF-8 character.
        if !bytes.ends_with(b"\n") {
            break;
        }
        if bytes.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let entry: LedgerEntry =
            serde_json::from_slice(&bytes).map_err(|error| LedgerError::Corrupt {
                path: path.to_path_buf(),
                line,
                message: error.to_string(),
            })?;
        if !first_input {
            entries.push(entry);
        } else if entry.worker.is_none()
            && matches!(
                entry.event,
                ThreadEvent::UserMessage { .. } | ThreadEvent::Steered { .. }
            )
        {
            entries.push(entry);
            break;
        }
    }
    Ok(entries)
}

#[cfg(test)]
mod tests;
