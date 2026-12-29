//! The media a message or `show_media` names, found on disk.

use super::*;

/// `file:///C:/a%20b.png` as `C:/a b.png`, and `file:///home/a.png` as `/home/a.png`.
pub(super) fn from_file_url(url: &str) -> Option<String> {
    let rest = url.strip_prefix("file://")?;
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    let bytes = rest.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let hex = |at: usize| bytes.get(at).and_then(|byte| (*byte as char).to_digit(16));
        match (bytes[index], hex(index + 1), hex(index + 2)) {
            (b'%', Some(high), Some(low)) => {
                decoded.push((high * 16 + low) as u8);
                index += 3;
            }
            (byte, ..) => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    let path = String::from_utf8(decoded).ok()?;
    // `/C:/...` is a Windows drive path behind the URL's slash.
    let drive = path.len() > 2 && path.as_bytes()[2] == b':' && path.starts_with('/');
    Some(if drive { path[1..].to_owned() } else { path })
}

/// Spec 75: the targets of Markdown links and images, `[a](target)` and `![a](<target>)`, whole,
/// so a path with spaces in a link still counts.
fn link_targets(text: &str) -> Vec<String> {
    let mut targets = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find("](") {
        rest = &rest[at + 2..];
        let (target, after) = if let Some(inner) = rest.strip_prefix('<') {
            match inner.find('>') {
                Some(end) => (&inner[..end], &inner[end + 1..]),
                None => break,
            }
        } else {
            match rest.find(')') {
                Some(end) => (&rest[..end], &rest[end..]),
                None => break,
            }
        };
        // A title after the target, `[a](b.png "title")`, is not part of it.
        let target = target.split(" \"").next().unwrap_or(target).trim();
        targets.push(target.to_owned());
        rest = after;
    }
    targets
}

/// Spec 101: the pictures that `difference` blocks compare. They are strings in JSON, so no word
/// of the message is their path.
fn compared(text: &str) -> Vec<String> {
    let mut named = Vec::new();
    let mut rest = text;
    while let Some((_, block)) = rest.split_once("```difference") {
        let (source, after) = block.split_once("\n```").unwrap_or((block, ""));
        if let Ok(part) = serde_json::from_str::<serde_json::Value>(source) {
            let images = ["before", "after"].map(|side| part[side]["image"].as_str());
            named.extend(images.into_iter().flatten().map(str::to_owned));
        }
        rest = after;
    }
    named
}

/// The words of a message that could be paths: link targets and code spans whole, and every
/// other word with the punctuation around it trimmed. `file://` URLs count as their paths.
fn candidates(text: &str) -> Vec<String> {
    let mut words = compared(text);
    words.extend(link_targets(text));
    for (index, part) in text.split('`').enumerate() {
        if index % 2 == 1 {
            words.push(part.trim().to_owned());
            continue;
        }
        for word in part.split_whitespace() {
            let word = word
                .trim_start_matches(['(', '[', '<', '"', '\'', '*', '!'])
                .trim_end_matches([')', ']', '>', '"', '\'', '*', ',', ';', ':', '.', '!', '?']);
            words.push(word.to_owned());
        }
    }
    let words = words
        .into_iter()
        .map(|word| from_file_url(&word).unwrap_or(word));
    words
        .filter(|word| {
            !word.is_empty()
                && !word.contains("://")
                && (word.contains(['/', '\\']) || word.contains('.'))
        })
        .collect()
}

/// What a message names that exists: each folder of images as its own group, then the loose
/// images, videos and files (with an extension in `media.fileExtensions`) as one group.
/// A relative path is taken from `base`, the thread's project.
pub fn find(text: &str, base: &Path, settings: &MediaSettings) -> Vec<MediaGroup> {
    collect(candidates(text), base, settings, false).0
}

/// Spec 75: what `show_media` names, any file it is; and the paths that do not exist.
pub fn show(
    paths: &[String],
    base: &Path,
    settings: &MediaSettings,
) -> (Vec<MediaGroup>, Vec<String>) {
    let paths = paths
        .iter()
        .map(|path| from_file_url(path.trim()).unwrap_or_else(|| path.trim().to_owned()))
        .collect();
    collect(paths, base, settings, true)
}

fn collect(
    words: Vec<String>,
    base: &Path,
    settings: &MediaSettings,
    any_file: bool,
) -> (Vec<MediaGroup>, Vec<String>) {
    let mut seen: Vec<PathBuf> = Vec::new();
    let mut groups = Vec::new();
    let mut loose = Vec::new();
    let mut missing = Vec::new();
    for word in words {
        let named = Path::new(word.trim_start_matches("./"));
        // Rebuilt from its parts, so `shots/` and `./a.png` read as `shots` and `a.png`.
        let path: PathBuf = if named.is_absolute() {
            named.components().collect()
        } else {
            base.join(named).components().collect()
        };
        let Ok(metadata) = std::fs::metadata(&path) else {
            missing.push(word);
            continue;
        };
        let key = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        if metadata.is_dir() {
            if let Some(group) = folder_group(&path, settings.folder_limit) {
                groups.push(group);
            }
            continue;
        }
        let wanted = any_file
            || match kind_of(&path) {
                MediaKind::Image | MediaKind::Video => true,
                MediaKind::File => extension(&path).is_some_and(|extension| {
                    settings
                        .file_extensions
                        .iter()
                        .any(|known| known.eq_ignore_ascii_case(&extension))
                }),
            };
        if wanted && let Some(file) = file(path) {
            loose.push(file);
        }
    }
    if !loose.is_empty() {
        groups.push(MediaGroup {
            folder: None,
            total: u32::try_from(loose.len()).unwrap_or(u32::MAX),
            files: loose,
        });
    }
    (groups, missing)
}

/// A folder's images and videos by name; none when it has neither.
fn folder_group(path: &Path, limit: u32) -> Option<MediaGroup> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(path)
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && kind_of(path) != MediaKind::File)
        .collect();
    if found.is_empty() {
        return None;
    }
    found.sort();
    let total = u32::try_from(found.len()).unwrap_or(u32::MAX);
    let files = found
        .into_iter()
        .take(usize::try_from(limit).unwrap_or(usize::MAX))
        .filter_map(file)
        .collect();
    Some(MediaGroup {
        folder: Some(path.display().to_string()),
        files,
        total,
    })
}
