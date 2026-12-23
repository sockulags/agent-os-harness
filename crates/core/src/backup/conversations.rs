//! Reads conversations for a backup, and makes imported ones fit this computer.

use std::io::{BufRead, Read, Write};
use std::path::Path;

use harness_contracts::{LedgerEntry, ThreadEvent, ThreadMeta, Trust, WaitingInbox};
use serde_json::Value;

use super::names::{on_network, plain_id};

/// No line Harness writes comes near this. It keeps a hostile file from filling the memory.
const MAX_LINE: u64 = 64 * 1024 * 1024;
/// Numbers above this are settings changes from another computer's log. This computer's log uses
/// the same low numbers for other changes, so an imported one must not be undone here.
pub(super) const FOREIGN_CHANGE: u64 = 1 << 52;

/// Copies whole, readable lines through `change`. A last line without its end is one still
/// being written, or one a crash cut off, and is left out.
pub(super) fn copy_lines(
    from: impl Read,
    to: &mut impl Write,
    mut change: impl FnMut(&LedgerEntry, &[u8]) -> Result<Option<Vec<u8>>, String>,
) -> Result<(), String> {
    let mut from = std::io::BufReader::new(from);
    let mut line = Vec::new();
    for number in 1u64.. {
        line.clear();
        (&mut from)
            .take(MAX_LINE)
            .read_until(b'\n', &mut line)
            .map_err(|error| error.to_string())?;
        if !line.ends_with(b"\n") {
            if line.len() as u64 == MAX_LINE {
                return Err(format!("line {number} is too long"));
            }
            return Ok(());
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let entry: LedgerEntry = serde_json::from_slice(&line)
            .map_err(|error| format!("line {number} cannot be read: {error}"))?;
        if entry.seq >= FOREIGN_CHANGE {
            return Err(format!("line {number} has an impossible number"));
        }
        let changed = change(&entry, &line)?;
        to.write_all(changed.as_deref().unwrap_or(&line))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// What an imported conversation is adapted to.
pub(super) struct Adapt {
    /// Old and new text in front of an attachment's path. Empty when the home is the same.
    moved: Vec<(String, String)>,
    /// The most a conversation may do without asking: what a new one here may do.
    pub(super) trust: Trust,
}

fn rank(trust: Trust) -> usize {
    Trust::ALL
        .iter()
        .position(|known| *known == trust)
        .unwrap_or(0)
}

pub(super) fn lower(trust: Trust, most: Trust) -> Trust {
    Trust::ALL[rank(trust).min(rank(most))]
}

impl Adapt {
    pub(super) fn new(old_home: &str, home: &Path, trust: Trust) -> Self {
        let home = home.to_string_lossy();
        let old = old_home.trim_end_matches(['/', '\\']);
        let mut moved = Vec::new();
        // A short path would match ordinary text.
        if old.len() > 3 && old != home.trim_end_matches(['/', '\\']) {
            let native = |path: &str| {
                let separator = std::path::MAIN_SEPARATOR;
                format!("{path}{separator}media{separator}")
            };
            for separator in ['\\', '/'] {
                let variant = if separator == '/' {
                    old.replace('\\', "/")
                } else {
                    old.to_owned()
                };
                moved.push((
                    format!("{variant}{separator}media{separator}"),
                    native(home.trim_end_matches(['/', '\\'])),
                ));
            }
        }
        Self { moved, trust }
    }

    fn text(&self, text: &mut String) -> bool {
        let mut changed = false;
        for (old, new) in &self.moved {
            if let Some(rest) = text.strip_prefix(old.as_str())
                && !rest.contains('\n')
            {
                // The whole text is one path. Its folders may use the other system's separator.
                *text = format!(
                    "{new}{}",
                    rest.replace(['/', '\\'], std::path::MAIN_SEPARATOR_STR)
                );
                return true;
            }
            if text.contains(old.as_str()) {
                *text = text.replace(old.as_str(), new);
                changed = true;
            }
        }
        changed
    }

    /// Points attachment paths at this home and takes network addresses out of file paths,
    /// so showing an imported conversation never contacts another computer.
    fn value(&self, value: &mut Value) -> bool {
        match value {
            Value::String(text) => self.text(text),
            Value::Array(items) => items
                .iter_mut()
                .fold(false, |changed, item| self.value(item) | changed),
            Value::Object(fields) => fields.iter_mut().fold(false, |changed, (key, field)| {
                if matches!(key.as_str(), "path" | "folder")
                    && let Value::String(path) = field
                    && on_network(path)
                {
                    *path = path.trim_start_matches(['/', '\\']).to_owned();
                    return true;
                }
                self.value(field) | changed
            }),
            _ => false,
        }
    }

    fn line(&self, entry: &LedgerEntry, line: &[u8]) -> Result<Option<Vec<u8>>, String> {
        let mut value: Value = serde_json::from_slice(line).map_err(|error| error.to_string())?;
        let mut changed = self.value(&mut value);
        if matches!(entry.event, ThreadEvent::SettingChanged { .. }) {
            for field in ["id", "undoes"] {
                let number = &mut value["event"]["change"][field];
                if let Some(id) = number.as_u64().filter(|id| *id < FOREIGN_CHANGE) {
                    *number = (id + FOREIGN_CHANGE).into();
                    changed = true;
                }
            }
        }
        if !changed {
            return Ok(None);
        }
        let mut bytes = serde_json::to_vec(&value).map_err(|error| error.to_string())?;
        bytes.push(b'\n');
        // What was read must still read as the same kind of line.
        serde_json::from_slice::<LedgerEntry>(&bytes).map_err(|error| error.to_string())?;
        Ok(Some(bytes))
    }

    pub(super) fn ledger(&self, from: impl Read, to: &mut impl Write) -> Result<(), String> {
        copy_lines(from, to, |entry, line| self.line(entry, line))
    }

    pub(super) fn waiting(&self, bytes: &[u8]) -> Result<Vec<u8>, String> {
        let mut value: Value = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        self.value(&mut value);
        let waiting: WaitingInbox =
            serde_json::from_value(value).map_err(|error| error.to_string())?;
        serde_json::to_vec(&waiting).map_err(|error| error.to_string())
    }

    /// The agent's own session is on the other computer, so the next message starts a new one
    /// that reads the conversation. `origin` is the project a working copy was made from.
    pub(super) fn meta(
        &self,
        id: &str,
        bytes: &[u8],
        origin: Option<&str>,
    ) -> Result<ThreadMeta, String> {
        let mut meta: ThreadMeta =
            serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        if meta.id != id || !plain_id(id) {
            return Err("its number does not match its folder".into());
        }
        if crate::clock::parse_utc_millis(&meta.created_at).is_none() {
            return Err("it has no date".into());
        }
        meta.session_id = None;
        meta.trust = lower(meta.trust, self.trust);
        meta.project = meta.project.and_then(local);
        let here = meta
            .project
            .as_deref()
            .is_some_and(|path| Path::new(path).is_dir());
        if !here && let Some(origin) = origin.map(str::to_owned).and_then(local) {
            meta.project = Some(origin);
        }
        Ok(meta)
    }
}

/// Git runs in project folders, so one on another computer is never linked from a file.
pub(super) fn local(path: String) -> Option<String> {
    (!on_network(&path)).then_some(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(event: &str) -> String {
        format!("{{\"seq\":1,\"at\":\"2026-12-20T10:00:00.000Z\",\"event\":{event}}}\n")
    }

    fn adapted(adapt: &Adapt, line: &str) -> Value {
        let mut out = Vec::new();
        adapt.ledger(line.as_bytes(), &mut out).unwrap();
        serde_json::from_slice(&out).unwrap()
    }

    fn message(path: &str, text: &str) -> String {
        entry(
            &serde_json::json!({"type": "userMessage", "text": text,
                "attachments": [{"path": path, "kind": "image", "bytes": 3}]})
            .to_string(),
        )
    }

    #[test]
    fn attachments_follow_the_home_and_network_paths_lose_their_address() {
        let home = Path::new("/new/home");
        let adapt = Adapt::new(r"C:\Users\a\.harness", home, Trust::Ask);
        let separator = std::path::MAIN_SEPARATOR;
        let expected = format!("/new/home{separator}media{separator}1-0{separator}a.png");
        let value = adapted(
            &adapt,
            &message(
                r"C:\Users\a\.harness\media\1-0\a.png",
                "see C:/Users/a/.harness/media/1-0/a.png",
            ),
        );
        assert_eq!(value["event"]["attachments"][0]["path"], expected);
        assert!(!value["event"]["text"].as_str().unwrap().contains("Users"));
        let value = adapted(&adapt, &message(r"\\evil\share\a.png", "x"));
        assert_eq!(
            value["event"]["attachments"][0]["path"],
            r"evil\share\a.png"
        );
        let same = message(r"D:\code\a.png", "x");
        assert_eq!(
            adapted(&adapt, &same),
            serde_json::from_str::<Value>(&same).unwrap()
        );
    }

    #[test]
    fn an_imported_settings_change_never_names_one_from_this_computers_log() {
        let line = entry(
            r#"{"type":"settingChanged","change":{"id":2,"at":"","thread":null,"scope":"global",
            "file":"f","key":"k","before":null,"after":null,"reason":"r","undoes":1}}"#,
        )
        .replace("\n ", " ");
        let adapt = Adapt::new("", Path::new("/h"), Trust::Ask);
        let once = adapted(&adapt, &line);
        assert_eq!(once["event"]["change"]["id"], FOREIGN_CHANGE + 2);
        assert_eq!(once["event"]["change"]["undoes"], FOREIGN_CHANGE + 1);
        assert_eq!(adapted(&adapt, &format!("{once}\n")), once);
    }

    #[test]
    fn only_whole_lines_are_copied_and_a_broken_one_is_an_error() {
        let whole = message("/a", "x");
        let copy = |text: &str| {
            let mut out = Vec::new();
            copy_lines(text.as_bytes(), &mut out, |_, _| Ok(None))
                .map(|()| String::from_utf8(out).unwrap())
        };
        assert_eq!(copy(&format!("{whole}{{\"seq\":2")).unwrap(), whole);
        assert!(
            copy(&format!("nonsense\n{whole}"))
                .unwrap_err()
                .contains("line 1")
        );
    }
}
