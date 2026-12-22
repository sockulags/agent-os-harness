//! Finds threads by what was said in them.
use harness_contracts::ThreadHit;

use super::*;

/// More threads than this are too many to look through; a longer search narrows them.
const MOST: usize = 30;
/// Characters kept before and after the match.
const AROUND: usize = 40;

impl ThreadStore {
    /// Threads in which the user or an agent said `words`, newest thread first. Reads the
    /// ledgers a line at a time, and only the lines that hold a message are parsed.
    pub fn search(&self, words: &str) -> Result<Vec<ThreadHit>, LedgerError> {
        let words = one_line(words).to_lowercase();
        if words.is_empty() {
            return Ok(Vec::new());
        }
        let mut hits = Vec::new();
        for meta in self.list()?.into_iter().filter(|meta| !meta.archived) {
            let path = self.root.join(&meta.id).join(LEDGER);
            // A ledger that cannot be read hides its thread from the results, not the others.
            if let Ok(file) = File::open(&path)
                && let Some(excerpt) = latest(BufReader::new(file), &words)
            {
                hits.push(ThreadHit {
                    id: meta.id,
                    excerpt,
                });
                if hits.len() == MOST {
                    break;
                }
            }
        }
        Ok(hits)
    }
}

fn latest(lines: impl BufRead, words: &str) -> Option<String> {
    let mut found = None;
    for line in lines.lines().map_while(Result::ok) {
        if ["userMessage", "agentMessage", "steered", "card"]
            .iter()
            .all(|kind| !line.contains(&format!("\"type\":\"{kind}\"")))
        {
            continue;
        }
        let Ok(entry) = serde_json::from_str::<LedgerEntry>(&line) else {
            continue;
        };
        let text = match entry.event {
            ThreadEvent::UserMessage { text, .. }
            | ThreadEvent::AgentMessage { text }
            | ThreadEvent::Steered { text, .. }
            | ThreadEvent::Card { question: text, .. } => text,
            _ => continue,
        };
        if let Some(excerpt) = excerpt(&one_line(&text), words) {
            found = Some(excerpt);
        }
    }
    found
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The text around the first match. Lowercasing can change a letter's length, so the match is
/// counted in letters of the original.
fn excerpt(text: &str, words: &str) -> Option<String> {
    let letters: Vec<char> = text.chars().collect();
    let lower: Vec<String> = letters
        .iter()
        .map(|letter| letter.to_lowercase().collect())
        .collect();
    let at = lower.concat().find(words)?;
    let mut passed = 0;
    let first = lower.iter().position(|letter| {
        passed += letter.len();
        passed > at
    })?;
    let start = first.saturating_sub(AROUND);
    let end = (first + words.chars().count() + AROUND).min(letters.len());
    let cut: String = letters[start..end].iter().collect();
    Some(format!(
        "{}{}{}",
        if start > 0 { "…" } else { "" },
        cut.trim(),
        if end < letters.len() { "…" } else { "" }
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_messages_in_any_case_and_skips_tools_and_archived_threads() {
        let home = tempfile::tempdir().unwrap();
        let store = ThreadStore::new(home.path());
        let mut said = store.create("One", "fake", None).unwrap();
        said.append(ThreadEvent::UserMessage {
            text: "Spara\nÅTERBETALNINGAR per kund".into(),
            attachments: vec![],
        })
        .unwrap();
        let mut tool = store.create("Two", "fake", None).unwrap();
        tool.append(ThreadEvent::ToolCall {
            id: "1".into(),
            title: "grep återbetalningar".into(),
            kind: "search".into(),
            status: "completed".into(),
            diffs: vec![],
        })
        .unwrap();
        let hits = store.search(" återbetalningar  per ").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, said.meta().id);
        assert_eq!(hits[0].excerpt, "Spara ÅTERBETALNINGAR per kund");
        assert!(store.search("  ").unwrap().is_empty());
        store
            .update_meta(&hits[0].id, |meta| meta.archived = true)
            .unwrap();
        assert!(store.search("återbetalningar").unwrap().is_empty());
    }

    #[test]
    fn an_excerpt_keeps_only_the_words_around_the_match() {
        let text = format!("{} İ needle {}", "a".repeat(100), "b".repeat(100));
        let cut = excerpt(&text, "needle").unwrap();
        assert!(cut.starts_with('…') && cut.ends_with('…'), "{cut}");
        assert!(cut.contains("İ needle b") && cut.chars().count() < 100);
        assert_eq!(excerpt("nothing", "needle"), None);
    }
}
