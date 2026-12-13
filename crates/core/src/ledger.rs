//! Threads and their append-only ledgers under `<Harness home>/threads/<id>/`.
//!
//! `ledger.jsonl` holds one `LedgerEntry` per line and is only ever appended to. `meta.json`
//! describes the thread and is replaced whole.

use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use harness_contracts::{LedgerEntry, RunState, ThreadChoice, ThreadEvent, ThreadMeta, Trust};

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

    pub fn create(
        &self,
        title: &str,
        provider: &str,
        project: Option<&str>,
    ) -> Result<Thread, LedgerError> {
        let created_at = clock::now_utc();
        let id = new_id(&created_at);
        let dir = self.root.join(&id);
        std::fs::create_dir_all(&self.root).map_err(io(&self.root))?;
        // Never reuse another thread's ledger if two starts get the same clock value.
        std::fs::create_dir(&dir).map_err(io(&dir))?;
        let meta = ThreadMeta {
            id,
            title: title.to_owned(),
            provider: provider.to_owned(),
            project: project.map(str::to_owned),
            created_at,
            session_id: None,
            model: None,
            thought_level: None,
            trust: Trust::default(),
            pinned: false,
            archived: false,
        };
        write_meta(&dir, &meta)?;
        Thread::open_dir(dir, meta)
    }

    pub fn open(&self, id: &str) -> Result<Thread, LedgerError> {
        // Ids are generated here; anything with a separator is not one of ours.
        if id.is_empty() || id.contains(['/', '\\', '.']) {
            return Err(LedgerError::NoThread(id.to_owned()));
        }
        let dir = self.root.join(id);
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

    fn thread_dir(&self, id: &str) -> Result<PathBuf, LedgerError> {
        // Ids are generated here; anything with a separator is not one of ours.
        if id.is_empty() || id.contains(['/', '\\', '.']) {
            return Err(LedgerError::NoThread(id.to_owned()));
        }
        let dir = self.root.join(id);
        if !dir.join(META).is_file() {
            return Err(LedgerError::NoThread(id.to_owned()));
        }
        Ok(dir)
    }

    /// Every thread, newest first. A folder without readable metadata is skipped.
    pub fn list(&self) -> Result<Vec<ThreadMeta>, LedgerError> {
        let entries = match std::fs::read_dir(&self.root) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(io(&self.root)(error)),
        };
        let mut threads: Vec<ThreadMeta> = entries
            .filter_map(Result::ok)
            .filter_map(|entry| read_meta(&entry.path()).ok())
            .collect();
        threads.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
        Ok(threads)
    }
}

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
    serde_json::from_str(&text).map_err(|error| LedgerError::Corrupt {
        path,
        line: 1,
        message: error.to_string(),
    })
}

fn write_meta(dir: &Path, meta: &ThreadMeta) -> Result<(), LedgerError> {
    write_json(dir, META, meta)
}

/// Replaces the file whole, so a crash leaves the old one or the new one.
fn write_json(dir: &Path, name: &str, value: &impl serde::Serialize) -> Result<(), LedgerError> {
    let path = dir.join(name);
    let temporary = dir.join(format!("{name}.tmp"));
    let json = serde_json::to_string_pretty(value).map_err(|error| LedgerError::Corrupt {
        path: path.clone(),
        line: 1,
        message: error.to_string(),
    })?;
    std::fs::write(&temporary, json + "\n").map_err(io(&temporary))?;
    std::fs::rename(&temporary, &path).map_err(io(&path))
}

pub struct Thread {
    dir: PathBuf,
    meta: ThreadMeta,
    file: File,
    next_seq: u64,
}

impl Thread {
    fn open_dir(dir: PathBuf, meta: ThreadMeta) -> Result<Self, LedgerError> {
        let path = dir.join(LEDGER);
        // Windows refuses to truncate through an append-only handle, so the repair gets its own.
        let mut repair = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(&path)
            .map_err(io(&path))?;
        drop_torn_tail(&mut repair, &path)?;
        drop(repair);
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
        })
    }

    pub fn meta(&self) -> &ThreadMeta {
        &self.meta
    }

    /// The gate's state for this thread's run, saved so a restart continues it.
    pub fn save_run_state(&self, state: &RunState) -> Result<(), LedgerError> {
        write_json(&self.dir, RUN, state)
    }

    pub fn run_state(&self) -> Result<Option<RunState>, LedgerError> {
        read_run(&self.dir)
    }

    /// Spec 46, 47: the model, thought level and trust level Lucas picked for the thread.
    pub fn set_choice(&mut self, choice: ThreadChoice) -> Result<(), LedgerError> {
        self.change_meta(|meta| {
            meta.model = choice.model;
            meta.thought_level = choice.thought_level;
            meta.trust = choice.trust;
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
        let mut meta = read_meta(&self.dir).unwrap_or_else(|_| self.meta.clone());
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
        self.file.write_all(line.as_bytes()).map_err(io(&path))?;
        self.file.sync_data().map_err(io(&path))?;
        self.next_seq += 1;
        Ok(entry)
    }

    /// Every entry, in the order written.
    pub fn replay(&self) -> Result<Vec<LedgerEntry>, LedgerError> {
        read_entries(&self.dir.join(LEDGER))
    }
}

/// A crash while writing can leave a last line without its newline; drop it so the next append
/// starts on a line of its own.
fn drop_torn_tail(file: &mut File, path: &Path) -> Result<(), LedgerError> {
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
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(io(path)(error)),
    };
    let lines: Vec<String> = BufReader::new(file)
        .lines()
        .collect::<Result<_, _>>()
        .map_err(io(path))?;
    let mut entries = Vec::with_capacity(lines.len());
    for (index, line) in lines.iter().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<LedgerEntry>(line) {
            Ok(entry) => entries.push(entry),
            // A torn last line is what a crash mid-write leaves; it was never acknowledged.
            Err(_) if index + 1 == lines.len() => {}
            Err(error) => {
                return Err(LedgerError::Corrupt {
                    path: path.to_path_buf(),
                    line: index + 1,
                    message: error.to_string(),
                });
            }
        }
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::Decision;

    #[test]
    fn a_sidebar_change_survives_the_open_sessions_own_writes() {
        let dir = tempfile::tempdir().unwrap();
        let store = ThreadStore::new(dir.path());
        let mut thread = store.create("Old title", "fake", None).unwrap();
        let id = thread.meta().id.clone();
        store
            .update_meta(&id, |meta| {
                meta.title = "New title".into();
                meta.pinned = true;
            })
            .unwrap();
        thread.set_session("s1").unwrap();
        let meta = store.meta(&id).unwrap();
        assert_eq!(
            (meta.title.as_str(), meta.pinned, meta.session_id.as_deref()),
            ("New title", true, Some("s1"))
        );
        thread
            .append(ThreadEvent::UserMessage {
                text: "hi".into(),
                attachments: Vec::new(),
            })
            .unwrap();
        assert_eq!(store.entries(&id).unwrap().len(), 1);
        assert!(store.ledger_len(&id).unwrap() > 0);
        assert!(matches!(
            store.update_meta("../x", |_| {}),
            Err(LedgerError::NoThread(_))
        ));
    }

    fn events() -> Vec<ThreadEvent> {
        vec![
            ThreadEvent::UserMessage {
                text: "How does the probe work?".into(),
                attachments: Vec::new(),
            },
            ThreadEvent::Plan {
                plan_revision: None,
                entries: vec!["playbooks/investigation.md".into(), "Read the code".into()],
                statuses: vec!["completed".into(), "in_progress".into()],
            },
            ThreadEvent::Gate {
                rule: "begin-before-edit".into(),
                subject: "src/main.rs".into(),
                decision: Decision::Refused,
                reason: "This run has not begun.".into(),
            },
            ThreadEvent::AgentMessage {
                text: "It starts the agent.".into(),
            },
            ThreadEvent::TurnEnded {
                stop_reason: "end_turn".into(),
            },
        ]
    }

    #[test]
    fn replays_the_same_events_in_order_after_a_restart() {
        let home = tempfile::tempdir().unwrap();
        let store = ThreadStore::new(home.path());
        let mut thread = store
            .create("Probe question", "claude", Some("/work/e-forms"))
            .unwrap();
        let id = thread.meta().id.clone();
        for event in events() {
            thread.append(event).unwrap();
        }
        thread.set_session("session-1").unwrap();
        drop(thread);

        let store = ThreadStore::new(home.path());
        let mut thread = store.open(&id).unwrap();
        let replayed = thread.replay().unwrap();
        assert_eq!(
            replayed
                .iter()
                .map(|entry| entry.event.clone())
                .collect::<Vec<_>>(),
            events()
        );
        assert_eq!(
            replayed.iter().map(|entry| entry.seq).collect::<Vec<_>>(),
            [1, 2, 3, 4, 5]
        );
        assert_eq!(thread.meta().session_id.as_deref(), Some("session-1"));
        assert_eq!(thread.meta().project.as_deref(), Some("/work/e-forms"));

        let next = thread
            .append(ThreadEvent::UserMessage {
                text: "And cancel?".into(),
                attachments: Vec::new(),
            })
            .unwrap();
        assert_eq!(next.seq, 6);
    }

    #[test]
    fn a_torn_last_line_is_ignored_and_the_next_append_starts_clean() {
        let home = tempfile::tempdir().unwrap();
        let store = ThreadStore::new(home.path());
        let mut thread = store.create("t", "codex", None).unwrap();
        let id = thread.meta().id.clone();
        thread
            .append(ThreadEvent::UserMessage {
                text: "one".into(),
                attachments: Vec::new(),
            })
            .unwrap();
        drop(thread);
        let ledger = home.path().join(&id).join(LEDGER);
        let mut file = OpenOptions::new().append(true).open(&ledger).unwrap();
        file.write_all(br#"{"seq":2,"at":"2026-12-08T00:00:00.000Z","event":{"type":"userMes"#)
            .unwrap();
        drop(file);

        let mut thread = store.open(&id).unwrap();
        assert_eq!(thread.replay().unwrap().len(), 1);
        let entry = thread
            .append(ThreadEvent::UserMessage {
                text: "two".into(),
                attachments: Vec::new(),
            })
            .unwrap();
        assert_eq!(entry.seq, 2);
        assert_eq!(thread.replay().unwrap().len(), 2);
    }

    #[test]
    fn a_damaged_line_in_the_middle_is_an_error() {
        let home = tempfile::tempdir().unwrap();
        let store = ThreadStore::new(home.path());
        let mut thread = store.create("t", "codex", None).unwrap();
        let id = thread.meta().id.clone();
        thread
            .append(ThreadEvent::UserMessage {
                text: "one".into(),
                attachments: Vec::new(),
            })
            .unwrap();
        drop(thread);
        let ledger = home.path().join(&id).join(LEDGER);
        let mut file = OpenOptions::new().append(true).open(&ledger).unwrap();
        file.write_all(b"not json\n").unwrap();
        drop(file);
        let mut thread = store.open(&id).unwrap();
        thread
            .append(ThreadEvent::UserMessage {
                text: "three".into(),
                attachments: Vec::new(),
            })
            .unwrap();

        let error = thread.replay().unwrap_err();
        assert!(
            matches!(error, LedgerError::Corrupt { line: 2, .. }),
            "{error}"
        );
    }

    #[test]
    fn lists_threads_newest_first_and_refuses_odd_ids() {
        let home = tempfile::tempdir().unwrap();
        let store = ThreadStore::new(home.path());
        assert!(store.list().unwrap().is_empty());
        let first = store
            .create("first", "claude", None)
            .unwrap()
            .meta()
            .clone();
        let second = store
            .create("second", "codex", None)
            .unwrap()
            .meta()
            .clone();
        std::fs::create_dir_all(home.path().join("not-a-thread")).unwrap();

        let listed = store.list().unwrap();
        assert_eq!(listed.len(), 2);
        assert!(listed.contains(&first) && listed.contains(&second));
        assert!(listed[0].created_at >= listed[1].created_at);
        assert!(matches!(
            store.open("../etc"),
            Err(LedgerError::NoThread(_))
        ));
        assert!(matches!(store.open("t0"), Err(LedgerError::NoThread(_))));
    }
}
