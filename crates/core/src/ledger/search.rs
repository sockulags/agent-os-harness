//! Finds threads by what was said in them.
use std::sync::LazyLock;

use harness_contracts::ThreadHit;
use regex::Regex;

use super::*;

mod scan;
#[cfg(test)]
mod tests;

/// More threads than this are too many to look through; a longer search narrows them.
const MOST: usize = 30;
/// Characters kept before and after the match.
const AROUND: usize = 40;

/// The events that hold something the user or an agent said.
static SAID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#""type":"(?:userMessage|agentMessage|steered|card)""#).expect("a fixed pattern")
});

impl ThreadStore {
    /// Threads in which the user or an agent said `words`, newest thread first. Reads the
    /// ledgers a piece at a time, and parses only the lines that may hold the words.
    pub fn search(&self, words: &str) -> Result<Vec<ThreadHit>, LedgerError> {
        let words = one_line(words).to_lowercase();
        if words.is_empty() {
            return Ok(Vec::new());
        }
        let mut scan = scan::Scan::new(&words);
        let mut hits = Vec::new();
        for meta in self.list()?.into_iter().filter(|meta| !meta.archived) {
            let path = self.root.join(&meta.id).join(LEDGER);
            // A ledger that cannot be read hides its thread from the results, not the others.
            if let Ok(file) = File::open(&path)
                && let Some(excerpt) = scan.latest(file, |line| said(line, &words))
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

/// The excerpt when `line` is a message that holds `words`. This decides; the scan only skips.
fn said(line: &str, words: &str) -> Option<String> {
    if !SAID.is_match(line) {
        return None;
    }
    let text = match serde_json::from_str::<LedgerEntry>(line).ok()?.event {
        ThreadEvent::UserMessage { text, .. }
        | ThreadEvent::AgentMessage { text }
        | ThreadEvent::Steered { text, .. }
        | ThreadEvent::Card { question: text, .. } => text,
        _ => return None,
    };
    excerpt(&one_line(&text), words)
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The text around the first match. Lowercasing can change a letter's length, so the match is
/// counted in letters of the original.
fn excerpt(text: &str, words: &str) -> Option<String> {
    // Letter by letter: `str::to_lowercase` looks at the neighbours of a Σ.
    let lower: String = text.chars().flat_map(char::to_lowercase).collect();
    let at = lower.find(words)?;
    let mut passed = 0;
    let first = text.chars().position(|letter| {
        passed += letter.to_lowercase().map(char::len_utf8).sum::<usize>();
        passed > at
    })?;
    let letters: Vec<char> = text.chars().collect();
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
