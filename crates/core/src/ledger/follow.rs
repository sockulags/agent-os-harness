use super::*;

/// The threads whose lines stay in memory between two reads.
const KEPT: usize = 4;

struct Lines {
    thread: String,
    /// Bytes already read, up to the end of a whole line.
    read: u64,
    entries: Vec<LedgerEntry>,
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
                entries: Vec::new(),
            },
        };
        lines.catch_up(&path)?;
        self.0.truncate(KEPT - 1);
        self.0.insert(0, lines);
        Ok(&self.0[0].entries)
    }

    pub fn forget(&mut self) {
        self.0.clear();
    }
}

impl Lines {
    fn catch_up(&mut self, path: &Path) -> Result<(), LedgerError> {
        let mut file = match File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(io(path)(error)),
        };
        // The ledger only grows. A shorter one was replaced by hand.
        if file.metadata().map_err(io(path))?.len() < self.read {
            self.read = 0;
            self.entries.clear();
        }
        file.seek(SeekFrom::Start(self.read)).map_err(io(path))?;
        let mut added = Vec::new();
        file.read_to_end(&mut added).map_err(io(path))?;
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
        Ok(())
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
