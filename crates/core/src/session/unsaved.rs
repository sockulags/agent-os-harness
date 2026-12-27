//! The words an agent is writing reach the ledger when the message is whole. Until then a copy
//! lies beside it, so a crash or a power cut does not take them.
use super::*;

const FILE: &str = "unsaved-words.json";
/// How much writing a crash may take.
const EVERY: Duration = Duration::from_secs(2);

#[derive(serde::Serialize, serde::Deserialize)]
struct Saved<T> {
    #[serde(flatten)]
    words: T,
    // Older copies contain only LiveText.
    next_seq: Option<u64>,
}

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

    fn save(&self, words: &LiveText, next_seq: u64) {
        let saved = serde_json::to_vec(&Saved {
            words,
            next_seq: Some(next_seq),
        })
        .map_err(std::io::Error::from)
        .and_then(|bytes| crate::atomic::replace(&self.path, &bytes, false));
        if let Err(error) = saved {
            crate::log::note(format!("Could not save the agent's words: {error}"));
        }
    }

    /// Saves what is in `slot` in a while. The slot is held meanwhile, so the copy cannot outlive
    /// the message it became.
    pub(super) fn save_soon(
        self,
        slot: LiveSlot,
        waiting: Arc<AtomicU64>,
        words: &LiveText,
        next_seq: u64,
    ) {
        // A pending timer can outlive a flush. Replace its sequence together with the text.
        {
            let mut current = lock_words(&slot);
            *current = Some(words.clone());
            if waiting.swap(next_seq, Ordering::SeqCst) != 0 {
                return;
            }
        }
        tokio::spawn(async move {
            tokio::time::sleep(EVERY).await;
            let words = lock_words(&slot);
            let next_seq = waiting.swap(0, Ordering::SeqCst);
            if let Some(words) = words.as_ref() {
                self.save(words, next_seq);
            }
        });
    }

    pub(super) fn clear(&self) {
        let _ = std::fs::remove_file(&self.path);
    }

    /// What Harness did not get to write in the ledger. Thoughts are not worth a message.
    pub(super) fn lost(&self, entries: &[LedgerEntry]) -> Option<ThreadEvent> {
        let Saved { words, next_seq }: Saved<LiveText> =
            serde_json::from_slice(&std::fs::read(&self.path).ok()?).ok()?;
        // A matching prefix only proves delivery if it was written after the save.
        // For older copies the start of the turn is the best available boundary.
        let known = entries
            .iter()
            .rev()
            .filter(|entry| entry.worker.is_none())
            .take_while(|entry| match next_seq {
                Some(seq) => entry.seq >= seq,
                None => !matches!(
                    entry.event,
                    ThreadEvent::UserMessage { .. } | ThreadEvent::TurnEnded { .. }
                ),
            })
            .any(|entry| match &entry.event {
                ThreadEvent::AgentMessage { text } => text.starts_with(&words.text),
                _ => false,
            });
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
    fn a_repeated_prefix_is_recovered_even_within_the_same_turn() {
        let home = tempfile::tempdir().unwrap();
        let mut thread = ThreadStore::new(home.path().join("threads"))
            .create("crash", "fake", None)
            .unwrap();
        let unsaved = Unsaved::of(home.path(), &thread.meta().id);
        thread
            .append(ThreadEvent::AgentMessage {
                text: "Yes please".into(),
            })
            .unwrap();
        unsaved.save(&words("Yes", false), thread.next_seq());
        thread
            .append_from(
                Some("worker"),
                ThreadEvent::AgentMessage {
                    text: "Yes too".into(),
                },
            )
            .unwrap();
        unsaved.recover(&mut thread).unwrap();
        assert_eq!(
            said(&thread),
            ["Main agent (fake): Yes please", "Main agent (fake): Yes"]
        );
    }

    #[test]
    fn older_copies_are_not_compared_with_answers_from_previous_turns() {
        let home = tempfile::tempdir().unwrap();
        let mut thread = ThreadStore::new(home.path().join("threads"))
            .create("crash", "fake", None)
            .unwrap();
        let unsaved = Unsaved::of(home.path(), &thread.meta().id);
        thread
            .append(ThreadEvent::AgentMessage {
                text: "Yes please".into(),
            })
            .unwrap();
        thread
            .append(ThreadEvent::UserMessage {
                text: "Again?".into(),
                attachments: Vec::new(),
            })
            .unwrap();
        std::fs::write(&unsaved.path, br#"{"thought":false,"text":"Yes"}"#).unwrap();
        unsaved.recover(&mut thread).unwrap();
        assert_eq!(said(&thread).last().unwrap(), "Main agent (fake): Yes");
    }

    #[test]
    fn words_from_before_a_crash_come_back_once() {
        let home = tempfile::tempdir().unwrap();
        let mut thread = crate::ledger::ThreadStore::new(home.path().join("threads"))
            .create("crash", "fake", None)
            .unwrap();
        let unsaved = Unsaved::of(home.path(), &thread.meta().id);
        unsaved.save(&words("half an ans", false), thread.next_seq());
        unsaved.recover(&mut thread).unwrap();
        unsaved.recover(&mut thread).unwrap();
        assert_eq!(said(&thread), ["Main agent (fake): half an ans"]);

        // The message reached the ledger, but the crash came before the copy was removed.
        unsaved.save(&words("whole", false), thread.next_seq());
        thread
            .append(ThreadEvent::AgentMessage {
                text: "whole answer".into(),
            })
            .unwrap();
        unsaved.recover(&mut thread).unwrap();
        unsaved.save(&words("thinking", true), thread.next_seq());
        unsaved.recover(&mut thread).unwrap();
        assert_eq!(said(&thread).len(), 2);

        // Damaged by the power cut itself.
        std::fs::write(&unsaved.path, b"{").unwrap();
        unsaved.recover(&mut thread).unwrap();
        assert!(!unsaved.path.exists());
    }
}
