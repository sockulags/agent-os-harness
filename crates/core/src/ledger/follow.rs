use super::*;

/// The threads whose lines stay in memory between two reads.
const KEPT: usize = 4;

/// How much of what was read is compared before reading on. It covers the sequence number and
/// time of an ordinary last line.
pub(super) const CHECKED: usize = 512;

struct Lines {
    thread: String,
    /// Bytes already read, up to the end of a whole line.
    read: u64,
    /// The last bytes already read. A ledger where they changed was replaced.
    end: Vec<u8>,
    entries: Vec<LedgerEntry>,
    #[cfg(test)]
    bytes: usize,
}

/// Reads only the lines added since the last time, for callers that ask after every event.
#[derive(Default)]
pub struct Followed(Vec<Lines>);

impl Followed {
    pub fn entries(
        &mut self,
        store: &ThreadStore,
        id: &str,
    ) -> Result<&[LedgerEntry], LedgerError> {
        let path = store.thread_dir(id)?.join(LEDGER);
        let mut lines = match self.0.iter().position(|lines| lines.thread == id) {
            Some(index) => self.0.remove(index),
            None => Lines {
                thread: id.to_owned(),
                read: 0,
                end: Vec::new(),
                entries: Vec::new(),
                #[cfg(test)]
                bytes: 0,
            },
        };
        lines.catch_up(&path)?;
        self.0.truncate(KEPT - 1);
        self.0.insert(0, lines);
        Ok(&self.0[0].entries)
    }

    /// Drops what the caller does not need from the thread read last, so less stays in memory.
    pub fn trim(&mut self, trim: impl FnOnce(&mut Vec<LedgerEntry>)) {
        if let Some(lines) = self.0.first_mut() {
            trim(&mut lines.entries);
        }
    }

    pub fn forget(&mut self) {
        self.0.clear();
    }
}

impl Lines {
    fn catch_up(&mut self, path: &Path) -> Result<(), LedgerError> {
        let mut file = match File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                self.restart();
                return Ok(());
            }
            Err(error) => return Err(io(path)(error)),
        };
        let mut found = Vec::new();
        file.seek(SeekFrom::Start(self.read - self.end.len() as u64))
            .map_err(io(path))?;
        file.read_to_end(&mut found).map_err(io(path))?;
        #[cfg(test)]
        {
            self.bytes += found.len();
        }
        // The ledger only grows. One that is shorter or differs here was replaced by hand.
        if !found.starts_with(&self.end) {
            self.restart();
            found.clear();
            file.seek(SeekFrom::Start(0)).map_err(io(path))?;
            file.read_to_end(&mut found).map_err(io(path))?;
        }
        let added = &found[self.end.len()..];
        // A line without its end is still being written.
        let whole = added
            .iter()
            .rposition(|byte| *byte == b'\n')
            .map_or(0, |at| at + 1);
        for line in added[..whole].split(|byte| *byte == b'\n') {
            if line.iter().all(u8::is_ascii_whitespace) {
                continue;
            }
            let entry = serde_json::from_slice(line).map_err(|error| LedgerError::Corrupt {
                path: path.to_path_buf(),
                line: self.entries.len() + 1,
                message: error.to_string(),
            })?;
            self.entries.push(entry);
        }
        self.read += whole as u64;
        let seen = &found[..self.end.len() + whole];
        self.end = seen[seen.len().saturating_sub(CHECKED)..].to_vec();
        Ok(())
    }

    fn restart(&mut self) {
        self.read = 0;
        self.end.clear();
        self.entries.clear();
    }
}

#[test]
fn following_reads_the_same_entries_as_a_full_replay() {
    let dir = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(dir.path());
    let error = |text: &str| ThreadEvent::Error {
        message: text.into(),
    };
    let mut followed = Followed::default();
    let mut threads: Vec<Thread> = (0..KEPT + 2)
        .map(|_| store.create("t", "fake", None).unwrap())
        .collect();
    for round in 0..3 {
        for thread in &mut threads {
            thread.append(error(&round.to_string())).unwrap();
            let id = thread.meta().id.clone();
            assert_eq!(
                followed.entries(&store, &id).unwrap(),
                thread.replay().unwrap()
            );
        }
        assert!(followed.0.len() <= KEPT);
    }
    let hot = threads.last_mut().unwrap();
    assert_eq!(followed.0[0].thread, hot.meta().id);
    hot.append(error("incremental")).unwrap();
    assert_eq!(
        followed.entries(&store, &hot.meta().id).unwrap(),
        hot.replay().unwrap()
    );
    let id = threads[0].meta().id.clone();
    let path = dir.path().join(&id).join(LEDGER);
    let mut file = OpenOptions::new().append(true).open(&path).unwrap();
    file.write_all(b"{\"seq\":").unwrap();
    assert_eq!(followed.entries(&store, &id).unwrap().len(), 3);
    std::fs::write(&path, "").unwrap();
    assert!(followed.entries(&store, &id).unwrap().is_empty());
}

#[test]
fn following_reads_only_added_bytes_and_notices_a_replaced_ledger() {
    let dir = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(dir.path());
    let mut thread = store.create("t", "fake", None).unwrap();
    let id = thread.meta().id.clone();
    let path = dir.path().join(&id).join(LEDGER);
    let error = |text: &str| ThreadEvent::Error {
        message: text.into(),
    };
    for n in 0..200 {
        thread.append(error(&format!("early {n}"))).unwrap();
    }
    let mut followed = Followed::default();
    followed.entries(&store, &id).unwrap();
    for n in 0..20 {
        let (before, length) = (followed.0[0].bytes, store.ledger_len(&id).unwrap());
        thread.append(error(&format!("late {n}"))).unwrap();
        let added = store.ledger_len(&id).unwrap() - length;
        followed.entries(&store, &id).unwrap();
        assert_eq!(followed.0[0].bytes - before, CHECKED + added as usize);
    }
    let text = std::fs::read_to_string(&path).unwrap();
    let same_length = text.replace("early", "other").replace("late", "past");
    let longer = same_length.replace("other", "another") + &text;
    for replaced in [same_length, longer] {
        std::fs::write(&path, replaced).unwrap();
        assert_eq!(
            followed.entries(&store, &id).unwrap(),
            store.entries(&id).unwrap()
        );
    }
    // An unreadable line fails every time, as a full read does, until it is repaired.
    let good = std::fs::read(&path).unwrap();
    std::fs::write(&path, [&good[..], b"broken\n"].concat()).unwrap();
    for _ in 0..2 {
        assert!(followed.entries(&store, &id).is_err());
        assert!(store.entries(&id).is_err());
    }
    std::fs::write(&path, &good).unwrap();
    assert_eq!(
        followed.entries(&store, &id).unwrap(),
        store.entries(&id).unwrap()
    );
    std::fs::remove_file(&path).unwrap();
    assert!(followed.entries(&store, &id).unwrap().is_empty());
}
