use std::cell::Cell;
use std::io::{Cursor, Error};

use super::scan::Scan;
use super::*;

mod before;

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

/// Random ledgers compared with the search as it was.
const ROUNDS: usize = 3_000;

/// The same numbers every run.
struct Dice(u64);

impl Dice {
    fn below(&mut self, most: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as usize % most
    }

    fn one<T: Copy>(&mut self, of: &[T]) -> T {
        of[self.below(of.len())]
    }
}

/// Letters that change length or shape in lower case, that JSON escapes, or that read like an
/// escape, among a few plain ones so that searches often match.
const LETTERS: &[&str] = &[
    "a",
    "A",
    "b",
    "n",
    "t",
    "u",
    "U",
    "0",
    "1",
    "k",
    "\u{212a}",
    "i",
    "I",
    "İ",
    "ı",
    "\u{307}",
    "s",
    "ß",
    "ẞ",
    "ſ",
    "σ",
    "ς",
    "Σ",
    "ΑΣ",
    "å",
    "Å",
    "\u{212b}",
    "Å",
    "ω",
    "\u{2126}",
    "ǆ",
    "ǅ",
    "Ǆ",
    "ﬁ",
    "é",
    "É",
    "e\u{301}",
    "Ꭰ",
    "ꭰ",
    "\u{10400}",
    "\u{10428}",
    "🙂",
    "漢",
    "\"",
    "\\",
    "\\n",
    "\\u0061",
    "/",
    "{",
    ".",
    "*",
    "[",
    "(?",
    " ",
    "  ",
    "\n",
    "\r\n",
    "\t",
    "\u{b}",
    "\u{c}",
    "\u{8}",
    "\u{1b}",
    "\u{1f}",
    "\u{7f}",
    "\u{85}",
    "\u{a0}",
    "\u{2003}",
    "\u{2028}",
    "\u{200b}",
];

fn letters(dice: &mut Dice, most: usize) -> String {
    (0..dice.below(most)).map(|_| dice.one(LETTERS)).collect()
}

fn event(dice: &mut Dice, text: String) -> ThreadEvent {
    match dice.below(8) {
        0 | 1 => ThreadEvent::UserMessage {
            text,
            attachments: vec![],
        },
        2 | 3 => ThreadEvent::AgentMessage { text },
        4 => ThreadEvent::Steered {
            text,
            attachments: vec![],
        },
        5 => ThreadEvent::Card {
            plan_revision: None,
            id: "c".into(),
            question: text.clone(),
            options: vec![text],
            recommended: None,
            steps: vec![],
            approval: None,
            set: None,
        },
        6 => ThreadEvent::AgentThought { text },
        _ => ThreadEvent::Error { message: text },
    }
}

/// The same JSON written another way: escapes nobody needs, inside and outside the message.
fn rewritten(dice: &mut Dice, line: &str) -> String {
    let mut out = String::new();
    let mut escaped = false;
    for letter in line.chars() {
        let plain = !escaped && !matches!(letter, '"' | '\\' | '{' | '}' | '[' | ']' | ':' | ',');
        if plain && letter == '/' {
            out.push_str("\\/");
        } else if plain && !letter.is_ascii_digit() && dice.below(12) == 0 {
            for unit in letter.encode_utf16(&mut [0; 2]) {
                out.push_str(&match dice.below(2) {
                    0 => format!("\\u{unit:04x}"),
                    _ => format!("\\u{unit:04X}"),
                });
            }
        } else {
            out.push(letter);
        }
        escaped = !escaped && letter == '\\';
    }
    out
}

fn ledger(dice: &mut Dice, texts: &[String]) -> Vec<u8> {
    let mut bytes = Vec::new();
    for (at, text) in texts.iter().enumerate() {
        let entry = LedgerEntry {
            seq: at as u64 + 1,
            at: "2026-12-27T00:00:00.000Z".into(),
            worker: None,
            event: event(dice, text.clone()),
        };
        let mut line = serde_json::to_string(&entry).unwrap();
        if dice.below(4) == 0 {
            line = rewritten(dice, &line);
        }
        let mut line = line.into_bytes();
        match dice.below(40) {
            0 => line.truncate(dice.below(line.len())),
            1 => {
                let at = dice.below(line.len());
                line[at] = 0xff;
            }
            2 => line.clear(),
            3 => line = text.clone().into_bytes(),
            _ => {}
        }
        bytes.extend(line);
        if at + 1 < texts.len() || dice.below(2) == 0 {
            bytes.extend_from_slice(dice.one(&[b"\n".as_slice(), b"\r\n"]));
        }
    }
    bytes
}

/// Hands out a ledger a few bytes at a time and may fail on the way.
struct Drip {
    bytes: Cursor<Vec<u8>>,
    step: usize,
    fails_at: u64,
}

impl Read for Drip {
    fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
        if self.bytes.position() >= self.fails_at {
            return Err(Error::other("the disk went away"));
        }
        let most = self.step.min(into.len());
        self.bytes.read(&mut into[..most])
    }
}

#[test]
fn finds_exactly_what_reading_every_message_found() {
    let mut dice = Dice(0x9e37_79b9_7f4a_7c15);
    let mut matches = 0;
    for round in 0..ROUNDS {
        let texts: Vec<_> = (0..1 + dice.below(6))
            .map(|_| letters(&mut dice, 14))
            .collect();
        // Mostly part of a message, in another case.
        let mut words = letters(&mut dice, 5);
        if dice.below(5) > 0 {
            let from: Vec<char> = dice
                .one(&texts.iter().collect::<Vec<_>>())
                .chars()
                .collect();
            let start = dice.below(from.len() + 1);
            let end = start + dice.below(from.len() - start + 1);
            words = from[start..end].iter().collect();
            words = match dice.below(3) {
                0 => words,
                1 => words.to_uppercase(),
                _ => words.to_lowercase(),
            };
        }
        let words = one_line(&words).to_lowercase();
        if words.is_empty() {
            continue;
        }
        let bytes = ledger(&mut dice, &texts);
        let step = 1 + dice.below(200);
        let fails_at = dice.one(&[u64::MAX, u64::MAX, u64::MAX, bytes.len() as u64 / 2]);
        let file = || Drip {
            bytes: Cursor::new(bytes.clone()),
            step,
            fails_at,
        };
        let old = before::latest(BufReader::new(file()), &words);
        let new = Scan::new(&words).latest(file(), |line| said(line, &words));
        assert_eq!(
            new,
            old,
            "round {round}, {words:?} in {}",
            String::from_utf8_lossy(&bytes)
        );
        matches += usize::from(old.is_some());
    }
    assert!(matches > ROUNDS / 6, "only {matches} searches matched");
}

/// Whether the scan hands a line with `text` in a message on to be read.
fn looks_at(text: &str, words: &str) -> bool {
    let line = serde_json::to_string(text).unwrap();
    let seen = Cell::new(false);
    Scan::new(words).latest(line.as_bytes(), |_| {
        seen.set(true);
        None
    });
    seen.get()
}

/// Rust and the regex crate can follow different versions of Unicode, so this asks about them all.
#[test]
fn no_letter_or_space_is_skipped_in_any_case() {
    let mut changed = 0;
    for letter in (char::MIN..=char::MAX).filter(|c| !c.to_lowercase().eq([*c])) {
        let lower: String = letter.to_lowercase().collect();
        assert!(
            looks_at(&format!("x{letter}y"), &format!("x{lower}y")),
            "{letter:?}"
        );
        changed += 1;
    }
    assert!(changed > 1_000);
    for space in (char::MIN..=char::MAX).filter(|c| c.is_whitespace()) {
        assert!(looks_at(&format!("x{space}{space}y"), "x y"), "{space:?}");
    }
}

/// A guard on work, not time: a line that cannot match costs no parsing and no memory.
#[test]
fn reads_only_the_messages_that_may_match_and_keeps_little_in_memory() {
    let mut bytes = Vec::new();
    for seq in 1..=20_000 {
        let text = if seq % 5_000 == 0 {
            "The Needle"
        } else {
            "a haystack of plain words"
        };
        let entry = LedgerEntry {
            seq,
            at: "2026-12-27T00:00:00.000Z".into(),
            worker: None,
            event: ThreadEvent::AgentMessage {
                text: format!("{text} {seq}"),
            },
        };
        serde_json::to_writer(&mut bytes, &entry).unwrap();
        bytes.push(b'\n');
    }
    let count = |words: &str| {
        let looked = Cell::new(0);
        let mut scan = Scan::new(words);
        let found = scan.latest(bytes.as_slice(), |line| {
            looked.set(looked.get() + 1);
            said(line, words)
        });
        assert!(scan.buffer.len() * 4 < bytes.len());
        (looked.get(), found)
    };
    assert_eq!(count("nowhere"), (0, None));
    let (looked, found) = count("the needle");
    assert!(looked <= 4, "{looked}");
    assert_eq!(found.unwrap(), "The Needle 20000");
}
