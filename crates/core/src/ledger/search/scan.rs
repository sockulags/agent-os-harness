//! Skips the ledger lines that cannot hold the words, without parsing them.
//!
//! The pattern matches the JSON as it stands in the file. It may match too much, because the
//! caller parses the line and decides. It must never match too little, so whatever could be
//! written in a way the pattern does not know makes the line a candidate.
use std::collections::HashMap;
use std::io::{ErrorKind, Read};
use std::sync::LazyLock;

use regex::Regex;

/// Bytes read at a time. Only a longer line makes the buffer grow, to that line.
const PIECE: usize = 256 * 1024;
/// Letters of the search that go into the pattern. The start is enough to skip lines.
const LETTERS: usize = 64;
/// A dot above. `İ` becomes `i` and this mark in lower case, the only letter to become two.
const DOT: char = '\u{307}';

/// The other letters that become a letter in lower case. Asked of Rust itself, a few
/// milliseconds once, because the regex crate can follow another version of Unicode.
static OTHERS: LazyLock<HashMap<char, String>> = LazyLock::new(|| {
    let mut others: HashMap<char, String> = HashMap::new();
    for letter in '\0'..=char::MAX {
        if let Some(lower) = letter.to_lowercase().next()
            && lower != letter
        {
            others.entry(lower).or_default().push(letter);
        }
    }
    others
});

pub(super) struct Scan {
    /// None reads every line.
    pattern: Option<Regex>,
    pub(super) buffer: Vec<u8>,
}

impl Scan {
    /// `words` are in lower case with single spaces between them.
    pub(super) fn new(words: &str) -> Self {
        Self {
            pattern: pattern(words).and_then(|pattern| Regex::new(&pattern).ok()),
            buffer: Vec::new(),
        }
    }

    /// What `check` says about the last line it accepts. Stops at the first line that is not
    /// text or cannot be read.
    pub(super) fn latest(
        &mut self,
        mut file: impl Read,
        check: impl Fn(&str) -> Option<String>,
    ) -> Option<String> {
        let mut found = None;
        // Bytes at the start of the buffer that wait for the rest of their line.
        let mut waiting = 0;
        loop {
            let filled = loop {
                if self.buffer.len() < waiting + PIECE {
                    self.buffer.resize(waiting + PIECE, 0);
                }
                match file.read(&mut self.buffer[waiting..]) {
                    Err(error) if error.kind() == ErrorKind::Interrupted => {}
                    read => break read,
                }
            };
            let Ok(read) = filled else {
                return found;
            };
            let end = waiting + read;
            let lines = if read == 0 {
                end
            } else if let Some(at) = self.buffer[waiting..end].iter().rposition(|b| *b == b'\n') {
                waiting + at + 1
            } else {
                waiting = end;
                continue;
            };
            let (text, whole) = readable(&self.buffer[..lines]);
            if let Some(newer) = self.last_in(text, &check) {
                found = Some(newer);
            }
            if read == 0 || !whole {
                return found;
            }
            self.buffer.copy_within(lines..end, 0);
            waiting = end - lines;
        }
    }

    /// The last accepted line of `text`.
    fn last_in(&self, text: &str, check: impl Fn(&str) -> Option<String>) -> Option<String> {
        let Some(pattern) = &self.pattern else {
            return text.lines().rev().find_map(check);
        };
        let mut candidates = Vec::new();
        let mut from = 0;
        while from < text.len()
            && let Some(hit) = pattern.find_at(text, from)
        {
            let start = text[..hit.start()].rfind('\n').map_or(0, |at| at + 1);
            let end = text[hit.start()..]
                .find('\n')
                .map_or(text.len(), |at| hit.start() + at);
            candidates.push(start..end);
            from = end + 1;
        }
        candidates
            .into_iter()
            .rev()
            .find_map(|line| check(&text[line]))
    }
}

/// The lines before the first one that is not UTF-8, and whether that is all of them.
fn readable(bytes: &[u8]) -> (&str, bool) {
    match std::str::from_utf8(bytes) {
        Ok(text) => (text, true),
        Err(error) => {
            let good = &bytes[..error.valid_up_to()];
            let line = good
                .iter()
                .rposition(|b| *b == b'\n')
                .map_or(0, |at| at + 1);
            (
                std::str::from_utf8(&good[..line]).unwrap_or_default(),
                false,
            )
        }
    }
}

/// Matches every JSON string in which `words` stand once it is read, put on one line and in
/// lower case. None when nothing useful can be said.
fn pattern(words: &str) -> Option<String> {
    let mut all = String::new();
    for letter in words.chars().take(LETTERS) {
        match letter {
            // Any run of whitespace became one space. Two forms are written as escapes.
            ' ' => all.push_str(r"(?:\s|\\[nrtf]|\\u00[01][0-9a-fA-F])+"),
            '"' => all.push_str(r#"\\""#),
            '\\' => all.push_str(r"\\\\"),
            '/' => all.push_str(r"\\?/"),
            DOT => all.push_str(r"\x{307}?"),
            // Written as escapes of several forms.
            letter if letter.is_control() => return None,
            letter => {
                all.push_str("(?:");
                all.push_str(&regex::escape(letter.encode_utf8(&mut [0; 4])));
                for other in OTHERS.get(&letter).into_iter().flat_map(|all| all.chars()) {
                    all.push('|');
                    all.push(other);
                }
                all.push(')');
            }
        }
    }
    // A search for nothing but dots would match everywhere.
    if words.chars().take(LETTERS).all(|letter| letter == DOT) {
        return None;
    }
    // Any letter can also be written as `\u` and its number, though Harness writes only control
    // characters so. Those are no letters, and as whitespace they are in the pattern above.
    all.push_str(r"|\\u(?:[^0]|0[^0]|00[^01])");
    Some(all)
}
