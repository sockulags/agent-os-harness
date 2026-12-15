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
            model: choice.model,
            thought_level: choice.thought_level,
            trust: choice.trust,
            mode: choice.mode.unwrap_or_default(),
            pinned: false,
            archived: false,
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
        })
    }
}
