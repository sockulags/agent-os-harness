//! The words an agent is writing reach the ledger when the message is whole. Until then a copy
//! lies beside it, so a crash or a power cut does not take them.
use super::*;

const FILE: &str = "unsaved-words.json";
/// How much writing a crash may take.
const EVERY: Duration = Duration::from_secs(2);

#[derive(Clone)]
pub(super) struct Unsaved {
    path: PathBuf,
}

impl Unsaved {
    pub(super) fn of(home: &Path, id: &str) -> Self {
        Self {
            path: home.join("threads").join(id).join(FILE),
        }
    }

    fn save(&self, words: &LiveText) {
        let saved = serde_json::to_vec(words)
            .map_err(std::io::Error::from)
            .and_then(|bytes| crate::atomic::replace(&self.path, &bytes, false));
        if let Err(error) = saved {
            crate::log::note(format!("Could not save the agent's words: {error}"));
        }
    }

    /// Saves what is in `slot` in a while. The slot is held meanwhile, so the copy cannot outlive
    /// the message it became.
    pub(super) fn save_soon(self, slot: LiveSlot, waiting: Arc<AtomicBool>) {
        if waiting.swap(true, Ordering::SeqCst) {
            return;
        }
        tokio::spawn(async move {
            tokio::time::sleep(EVERY).await;
            let words = lock_words(&slot);
            waiting.store(false, Ordering::SeqCst);
            if let Some(words) = words.as_ref() {
                self.save(words);
            }
        });
    }

    pub(super) fn clear(&self) {
        let _ = std::fs::remove_file(&self.path);
    }

    /// What Harness did not get to write in the ledger. Thoughts are not worth a message.
    pub(super) fn lost(&self, entries: &[LedgerEntry]) -> Option<ThreadEvent> {
        let words: LiveText = serde_json::from_slice(&std::fs::read(&self.path).ok()?).ok()?;
        let written = entries.iter().rev().find_map(|entry| match &entry.event {
            ThreadEvent::AgentMessage { text } if entry.worker.is_none() => Some(text),
            _ => None,
        });
        let known = written.is_some_and(|text| text.starts_with(&words.text));
        (!words.thought && !known && !words.text.trim().is_empty())
            .then_some(ThreadEvent::AgentMessage { text: words.text })
    }

    pub(super) fn recover(&self, thread: &mut Thread) -> Result<(), SessionError> {
        if let Some(event) = self.lost(&thread.replay()?) {
            thread.append(event)?;
        }
        self.clear();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str, thought: bool) -> LiveText {
        LiveText {
            thought,
            text: text.into(),
        }
    }

    fn said(thread: &Thread) -> Vec<String> {
        crate::session::thread_messages(&thread.replay().unwrap(), "fake")
            .into_iter()
            .map(|(_, text)| text)
            .collect()
    }

    #[test]
    fn words_from_before_a_crash_come_back_once() {
        let home = tempfile::tempdir().unwrap();
        let mut thread = crate::ledger::ThreadStore::new(home.path().join("threads"))
            .create("crash", "fake", None)
            .unwrap();
        let unsaved = Unsaved::of(home.path(), &thread.meta().id);
        unsaved.save(&words("half an ans", false));
        unsaved.recover(&mut thread).unwrap();
        unsaved.recover(&mut thread).unwrap();
        assert_eq!(said(&thread), ["Main agent (fake): half an ans"]);

        // The message reached the ledger, but the crash came before the copy was removed.
        thread
            .append(ThreadEvent::AgentMessage {
                text: "whole answer".into(),
            })
            .unwrap();
        unsaved.save(&words("whole", false));
        unsaved.recover(&mut thread).unwrap();
        unsaved.save(&words("thinking", true));
        unsaved.recover(&mut thread).unwrap();
        assert_eq!(said(&thread).len(), 2);

        // Damaged by the power cut itself.
        std::fs::write(&unsaved.path, b"{").unwrap();
        unsaved.recover(&mut thread).unwrap();
        assert!(!unsaved.path.exists());
    }
}
