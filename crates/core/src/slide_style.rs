//! The looks that the user saved for slides. Each is an ordinary deck in `slide-styles` in the
//! Harness home, named as the style is, and stands alone: its pictures are inside it.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use harness_contracts::SlideStyle;
use regex::Regex;

use crate::ledger::ThreadStore;
use crate::thread_files;

const FOLDER: &str = "slide-styles";
const ENDING: &str = ".slides.html";
/// The one that comes with Squad.
const BASE: &str = "Squad";
const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_NAME: usize = 60;
/// A picture written into the file. Longer ones are left out of what an agent reads.
const MAX_DATA: usize = 600;
/// A larger picture is content of the one deck, and leaves its place empty in the style.
const MAX_PICTURE: usize = 300_000;
/// How many slides are kept of a deck whose slides name no layout.
const MAX_SLIDES: usize = 12;

fn pattern(text: &str) -> Regex {
    Regex::new(text).expect("the pattern is fixed")
}
static STYLE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r#"(?i)<style\b[^>]*\bdata-style\b(\s*=\s*("[^"]*"|'[^']*'))?"#));
static SECTION: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?i)<(/?)section\b[^>]*>"));
static CLASS: LazyLock<Regex> = LazyLock::new(|| pattern(r#"(?i)\sclass\s*=\s*["']?([^"'>]+)"#));
static PICTURE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r#"(?i)(<img\b[^>]*?\ssrc\s*=\s*)("[^"]*"|'[^']*')"#));
static ADDRESS: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?i)^([a-z][a-z\d+.-]*:|//|$)"));

/// The style that `path` names, if it is one of the user's.
pub(crate) fn named(home: &Path, path: &str) -> Option<PathBuf> {
    let file = Path::new(path);
    (file.parent() == Some(&home.join(FOLDER)) && path.ends_with(ENDING) && file.is_file())
        .then(|| file.to_owned())
}

/// A name that is also a file name on every system, or why it is none.
fn checked(name: &str) -> Result<String, String> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err("Give the style a name.".into());
    }
    if name.chars().count() > MAX_NAME {
        return Err(format!("Choose a name of at most {MAX_NAME} letters."));
    }
    let first = name.split('.').next().unwrap_or_default().to_uppercase();
    let device = matches!(first.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (first.len() == 4
            && (first.starts_with("COM") || first.starts_with("LPT"))
            && first.ends_with(|last: char| last.is_ascii_digit()));
    if device
        || name.starts_with('.')
        || name.ends_with('.')
        || name.contains(|one: char| one.is_control() || "<>:\"/\\|?*&".contains(one))
    {
        return Err("Choose a name without signs such as / : ? and &.".into());
    }
    if name.eq_ignore_ascii_case(BASE) {
        return Err(format!(
            "{BASE} is the style that comes with the app. Choose another name."
        ));
    }
    Ok(name)
}

pub fn list(home: &Path) -> Result<Vec<SlideStyle>, String> {
    let Ok(entries) = fs::read_dir(home.join(FOLDER)) else {
        return Ok(Vec::new());
    };
    let mut styles: Vec<SlideStyle> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.strip_suffix(ENDING)?.to_owned();
            let path = entry.path().to_string_lossy().into_owned();
            let text = thread_files::open(&entry.path(), path.clone()).ok()?.text;
            Some(SlideStyle { name, path, text })
        })
        .collect();
    styles.sort_by_key(|style| style.name.to_lowercase());
    Ok(styles)
}

/// The style of that name. Windows and macOS see no difference between large and small letters.
fn find(home: &Path, name: &str) -> Result<Option<SlideStyle>, String> {
    let name = name.to_lowercase();
    Ok(list(home)?
        .into_iter()
        .find(|style| style.name.to_lowercase() == name))
}

/// Puts a style in place, or takes it away. Answers with the text it had before.
pub fn set(home: &Path, name: &str, text: Option<&str>) -> Result<Option<String>, String> {
    let failed = |error: std::io::Error| format!("Cannot save the style: {error}");
    let name = checked(name)?;
    let before = find(home, &name)?;
    if let Some(text) = text {
        if text.len() > MAX_BYTES {
            return Err("The style would be larger than 2 MB, so it was not saved.".into());
        }
        let folder = home.join(FOLDER);
        fs::create_dir_all(&folder).map_err(failed)?;
        let file = folder.join(format!("{name}{ENDING}"));
        crate::atomic::replace(&file, text.as_bytes(), true).map_err(failed)?;
        // The same name in other letters was another file on Linux.
        if let Some(old) = &before
            && old.name != name
            && list(home)?.iter().any(|one| one.name == old.name)
            && list(home)?.iter().any(|one| one.name == name)
        {
            fs::remove_file(&old.path).map_err(failed)?;
        }
    } else if let Some(old) = &before {
        fs::remove_file(&old.path).map_err(failed)?;
    }
    Ok(before.map(|style| style.text))
}

pub fn rename(home: &Path, from: &str, to: &str) -> Result<(), String> {
    let to = checked(to)?;
    let old = find(home, from)?.ok_or("This style is no longer there.")?;
    if old.name == to {
        return Ok(());
    }
    if find(home, &to)?.is_some_and(|other| other.name != old.name) {
        return Err(taken(&to));
    }
    // The new one stands before the old one goes. On Windows they are one file when only the
    // size of the letters differs.
    if old.name.to_lowercase() == to.to_lowercase() {
        fs::remove_file(&old.path).map_err(|error| format!("Cannot rename the style: {error}"))?;
    }
    set(home, &to, Some(&with_name(&old.text, &to)))?;
    if old.name.to_lowercase() != to.to_lowercase() {
        set(home, &old.name, None)?;
    }
    Ok(())
}

fn taken(name: &str) -> String {
    format!("There is already a style named {name}.")
}

/// Saves the look of a deck in the thread's folder. Answers with the style that had the name before.
pub fn save(
    store: &ThreadStore,
    id: &str,
    home: &Path,
    path: &str,
    name: &str,
    replace: bool,
) -> Result<Option<String>, String> {
    save_from(&thread_files::root(store, id)?, home, path, name, replace)
}

pub(crate) fn save_from(
    root: &Path,
    home: &Path,
    path: &str,
    name: &str,
    replace: bool,
) -> Result<Option<String>, String> {
    let name = checked(name)?;
    if !replace && find(home, &name)?.is_some() {
        return Err(taken(&name));
    }
    let deck = thread_files::read_in(root, path)?;
    if !deck.path.to_lowercase().ends_with(ENDING) {
        return Err(format!("{path} is not a slides file."));
    }
    let folder = Path::new(&deck.path).parent().unwrap_or(Path::new(""));
    let style = as_style(&deck.text, |address| {
        let inside = folder.join(decoded(address));
        thread_files::picture_in(root, &inside.to_string_lossy()).ok()
    });
    if slides(&style).is_empty() {
        return Err("There are no slides in this file to make a style of.".into());
    }
    set(home, &name, Some(&with_name(&style, &name)))
}

fn with_name(text: &str, name: &str) -> String {
    STYLE
        .replace(text, |found: &regex::Captures| {
            let whole = &found[0];
            let start = found
                .get(1)
                .map_or(whole, |value| &whole[..whole.len() - value.len()]);
            format!("{start}=\"{name}\"")
        })
        .into_owned()
}

/// Where each slide starts and ends.
fn slides(text: &str) -> Vec<(usize, usize)> {
    let body = text.find("<body").unwrap_or(0);
    let (mut found, mut depth, mut start) = (Vec::new(), 0usize, 0);
    for tag in SECTION.captures_iter(&text[body..]) {
        let place = tag.get(0).expect("the whole match is always there");
        if tag[1].is_empty() {
            if depth == 0 {
                start = body + place.start();
            }
            depth += 1;
        } else if depth > 0 {
            depth -= 1;
            if depth == 0 {
                found.push((start, body + place.end()));
            }
        }
    }
    found
}

/// The deck as a style: each layout once, with its small pictures inside.
fn as_style(text: &str, picture: impl Fn(&str) -> Option<String>) -> String {
    let mut seen = Vec::new();
    let mut kept = String::with_capacity(text.len());
    let mut last = 0;
    for (from, to) in slides(text) {
        let tag = &text[from..from + text[from..to].find('>').unwrap_or(0)];
        let layout = CLASS.captures(tag).map(|class| class[1].trim().to_owned());
        let more = match &layout {
            Some(layout) => seen.contains(layout),
            None => seen.len() >= MAX_SLIDES,
        };
        seen.push(layout.unwrap_or_else(|| from.to_string()));
        if more {
            // Its line goes with it, so that none is left empty.
            let start = text[..from].trim_end_matches([' ', '\t']).len();
            kept.push_str(&text[last..start.max(last)]);
            last = to + text[to..].len() - text[to..].trim_start().len();
        }
    }
    kept.push_str(&text[last..]);
    PICTURE
        .replace_all(&kept, |found: &regex::Captures| {
            let address = found[2].trim_matches(['"', '\'']);
            if ADDRESS.is_match(address) {
                return found[0].to_owned();
            }
            let data = picture(address)
                .filter(|data| data.len() <= MAX_PICTURE)
                .unwrap_or_default();
            format!("{}\"{data}\"", &found[1])
        })
        .into_owned()
}

/// The file that an address in the deck names.
fn decoded(address: &str) -> String {
    let address = address.split(['?', '#']).next().unwrap_or_default();
    let bytes = address.as_bytes();
    let (mut out, mut at) = (Vec::with_capacity(bytes.len()), 0);
    while at < bytes.len() {
        let code = (bytes[at] == b'%')
            .then(|| bytes.get(at + 1..at + 3))
            .flatten()
            .and_then(|digits| u8::from_str_radix(std::str::from_utf8(digits).ok()?, 16).ok());
        out.push(code.unwrap_or(bytes[at]));
        at += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What an agent that makes slides is told: which styles there are, or all of one of them.
pub(crate) fn for_agent(home: &Path, name: Option<&str>) -> Result<String, String> {
    if let Some(name) = name {
        let style = find(home, name)?
            .ok_or_else(|| format!("The user has saved no style named {name}."))?;
        return Ok(format!(
            "The style {} is the file {}. Start a new deck as a copy of that file, made with a command, and then replace its slides. Long picture data is left out below, so never write the file from this text.\n\n{}",
            style.name,
            style.path,
            without_data(&style.text)
        ));
    }
    let base = format!(
        "{BASE} is the base style, in the look of the app: dark, calm and with one light color. Read it as the file styles/squad.html of this skill."
    );
    let names: Vec<_> = list(home)?.into_iter().map(|style| style.name).collect();
    Ok(if names.is_empty() {
        format!("{base} The user has saved no styles of their own.")
    } else {
        format!(
            "{base}\n\nThe user has saved these styles. Read one as the file style/NAME of this skill:\n- {}",
            names.join("\n- ")
        )
    })
}

fn without_data(text: &str) -> String {
    let mut rest = text;
    let mut out = String::with_capacity(text.len());
    while let Some(at) = rest.find("data:") {
        let (before, data) = rest.split_at(at);
        out.push_str(before);
        let end = data.find(['"', '\'', ')', '\n', '<']).unwrap_or(data.len());
        let kept = data[..end].find(',').map_or(5, |comma| comma + 1);
        if end > MAX_DATA {
            out.push_str(&data[..kept]);
            out.push_str("[left out]");
        } else {
            out.push_str(&data[..end]);
        }
        rest = &data[end..];
    }
    out + rest
}

#[cfg(test)]
#[path = "slide_style/tests.rs"]
mod tests;
