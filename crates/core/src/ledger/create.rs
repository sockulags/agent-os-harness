use super::*;

impl ThreadStore {
    pub fn create(
        &self,
        title: &str,
        provider: &str,
        project: Option<&str>,
    ) -> Result<Thread, LedgerError> {
        self.create_with_choice(title, provider, project, ThreadChoice::default())
    }

    pub(crate) fn create_with_choice(
        &self,
        title: &str,
        provider: &str,
        project: Option<&str>,
        choice: ThreadChoice,
    ) -> Result<Thread, LedgerError> {
        let created_at = clock::now_utc();
        let (id, dir) = self.reserve_directory(new_id(&created_at))?;
        let meta = ThreadMeta {
            id,
            title: title.to_owned(),
            provider: provider.to_owned(),
            project: project.map(str::to_owned),
            created_at,
            session_id: None,
            model: choice.model,
            thought_level: choice.thought_level,
            trust: choice.trust,
            confirmed_model_name: None,
            level_fallback: None,
            done_through: None,
            pinned: false,
            archived: false,
            member: None,
        };
        // Publish the metadata only after the new, empty ledger exists.
        let path = dir.join(LEDGER);
        let file = OpenOptions::new()
            .append(true)
            .create_new(true)
            .open(&path)
            .map_err(io(&path))?;
        write_meta(&dir, &meta)?;
        Ok(Thread {
            dir,
            meta,
            file,
            next_seq: 1,
            torn: false,
        })
    }

    fn reserve_directory(&self, seed: String) -> Result<(String, PathBuf), LedgerError> {
        std::fs::create_dir_all(&self.root).map_err(io(&self.root))?;
        // Simultaneous Windows starts can read the same clock tick. Only mkdir
        // establishes ownership, including when another process uses this home.
        let mut id = seed.clone();
        let mut suffix = 0u64;
        loop {
            let dir = self.root.join(&id);
            match std::fs::create_dir(&dir) {
                Ok(()) => return Ok((id, dir)),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    suffix += 1;
                    id = format!("{seed}-{suffix:x}");
                }
                Err(error) => return Err(io(&dir)(error)),
            }
        }
    }
}

#[test]
fn simultaneous_starts_with_the_same_id_reserve_separate_directories() {
    let home = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(home.path());
    let seed = "t20261215070721-7185c200";
    let original = home.path().join(seed);
    std::fs::create_dir(&original).unwrap();
    std::fs::write(original.join(LEDGER), "keep").unwrap();
    let mut ids = std::thread::scope(|scope| {
        let start = || store.reserve_directory(seed.to_owned()).unwrap();
        let other = scope.spawn(start);
        [start(), other.join().unwrap()]
    });
    ids.sort();
    assert_eq!(ids[0].0, format!("{seed}-1"));
    assert_eq!(ids[1].0, format!("{seed}-2"));
    for (id, dir) in ids {
        assert_eq!(dir, home.path().join(id));
        assert!(dir.is_dir());
    }
    assert_eq!(
        std::fs::read_to_string(original.join(LEDGER)).unwrap(),
        "keep"
    );
}
