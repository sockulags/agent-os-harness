//! The search as it was before the scan, kept unchanged to compare with.
use super::super::*;

pub(super) fn latest(lines: impl BufRead, words: &str) -> Option<String> {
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
