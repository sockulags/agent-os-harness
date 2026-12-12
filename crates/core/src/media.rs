//! Spec 68: the images, videos, files and diffs a thread shows, and the files Lucas attaches.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use harness_acp::schema as acp;
use harness_contracts::{FileDiff, MediaFile, MediaGroup, MediaKind, MediaSettings};

const IMAGES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];
const VIDEOS: &[&str] = &["mp4", "webm", "mov", "m4v"];

/// Where saved attachments and the agent's own images live.
pub fn folder(home: &Path) -> PathBuf {
    home.join("media")
}

fn extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
}

/// An image or a video by its extension; anything else is a plain file.
pub fn kind_of(path: &Path) -> MediaKind {
    match extension(path) {
        Some(extension) if IMAGES.contains(&extension.as_str()) => MediaKind::Image,
        Some(extension) if VIDEOS.contains(&extension.as_str()) => MediaKind::Video,
        _ => MediaKind::File,
    }
}

/// The MIME type the app serves a file with.
pub fn mime_of(path: &Path) -> &'static str {
    match extension(path).as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("bmp") => "image/bmp",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("pdf") => "application/pdf",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("m4a") => "audio/mp4",
        Some("ogg") => "audio/ogg",
        Some("csv") => "text/csv",
        Some("tsv") => "text/tab-separated-values",
        Some("md" | "markdown" | "txt" | "log") => "text/plain",
        _ => "application/octet-stream",
    }
}

fn file(path: PathBuf) -> Option<MediaFile> {
    let bytes = std::fs::metadata(&path).ok()?.len();
    Some(MediaFile {
        kind: kind_of(&path),
        path: path.display().to_string(),
        bytes,
    })
}

/// `file:///C:/a%20b.png` as `C:/a b.png`, and `file:///home/a.png` as `/home/a.png`.
fn from_file_url(url: &str) -> Option<String> {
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

/// The words of a message that could be paths: link targets and code spans whole, and every
/// other word with the punctuation around it trimmed. `file://` URLs count as their paths.
fn candidates(text: &str) -> Vec<String> {
    let mut words = link_targets(text);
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

/// A unified diff of one file's change, with two lines of context around each hunk.
pub fn diff(path: &str, old: Option<&str>, new: &str) -> FileDiff {
    let old = old.unwrap_or_default();
    let lines = similar::TextDiff::from_lines(old, new);
    let mut added = 0;
    let mut removed = 0;
    let mut patch = String::new();
    for hunk in lines.unified_diff().context_radius(2).iter_hunks() {
        patch.push_str(&format!("{}\n", hunk.header()));
        for change in hunk.iter_changes() {
            let sign = match change.tag() {
                similar::ChangeTag::Insert => {
                    added += 1;
                    '+'
                }
                similar::ChangeTag::Delete => {
                    removed += 1;
                    '-'
                }
                similar::ChangeTag::Equal => ' ',
            };
            patch.push(sign);
            patch.push_str(change.value().trim_end_matches(['\n', '\r']));
            patch.push('\n');
        }
    }
    FileDiff {
        path: path.to_owned(),
        added,
        removed,
        patch: patch.trim_end().to_owned(),
    }
}

/// The diffs in a tool call's content, each path relative to `base` when it is inside it.
pub fn diffs_of(content: &[acp::ToolCallContent], base: Option<&Path>) -> Vec<FileDiff> {
    content
        .iter()
        .filter_map(|content| match content {
            acp::ToolCallContent::Diff(change) => Some(diff(
                &base
                    .and_then(|base| change.path.strip_prefix(base).ok())
                    .unwrap_or(&change.path)
                    .display()
                    .to_string(),
                change.old_text.as_deref(),
                &change.new_text,
            )),
            _ => None,
        })
        .collect()
}

/// A file name that is safe on Windows and keeps its extension.
fn safe_name(name: &str) -> String {
    let name = Path::new(name)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let clean: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let clean = clean.trim_matches(['.', '-']).to_owned();
    if clean.is_empty() {
        "file".to_owned()
    } else {
        clean
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SaveError {
    #[error("{name} is {size} MB; files up to {limit} MB can be attached (media.attachmentMaxMb)")]
    TooLarge { name: String, size: u64, limit: u32 },
    #[error("could not save {name}: {source}")]
    Io {
        name: String,
        source: std::io::Error,
    },
}

/// Saves a file Lucas attached, or an image the agent sent, in its own folder under
/// `~/.harness/media`, so two files with one name never meet.
pub fn save(home: &Path, name: &str, bytes: &[u8], limit_mb: u32) -> Result<MediaFile, SaveError> {
    let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
    if size > u64::from(limit_mb) * 1024 * 1024 {
        return Err(SaveError::TooLarge {
            name: name.to_owned(),
            size: size.div_ceil(1024 * 1024),
            limit: limit_mb,
        });
    }
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_millis());
    let slot = format!("{stamp}-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let dir = folder(home).join(slot);
    let path = dir.join(safe_name(name));
    let io = |source| SaveError::Io {
        name: name.to_owned(),
        source,
    };
    std::fs::create_dir_all(&dir).map_err(io)?;
    std::fs::write(&path, bytes).map_err(io)?;
    Ok(MediaFile {
        kind: kind_of(&path),
        path: path.display().to_string(),
        bytes: size,
    })
}

/// True for a file `save` wrote: only those may ride along with a message.
pub fn is_saved(home: &Path, file: &MediaFile) -> bool {
    let root = std::fs::canonicalize(folder(home));
    let path = std::fs::canonicalize(&file.path);
    matches!((root, path), (Ok(root), Ok(path)) if path.starts_with(&root))
}

/// The file extension an image MIME type is saved with.
pub fn extension_for(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        _ => "png",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> MediaSettings {
        MediaSettings::default()
    }

    #[test]
    fn spec_68_a_named_folder_of_images_is_one_group_in_name_order() {
        let project = tempfile::tempdir().unwrap();
        let shots = project.path().join("shots");
        std::fs::create_dir(&shots).unwrap();
        for name in ["b.png", "a.png", "c.jpg", "notes.txt"] {
            std::fs::write(shots.join(name), b"x").unwrap();
        }
        let groups = find(
            "Screenshots: `shots/` (3 PNG).",
            project.path(),
            &settings(),
        );
        assert_eq!(groups.len(), 1);
        let group = &groups[0];
        assert_eq!(group.total, 3);
        assert!(group.folder.as_deref().unwrap().ends_with("shots"));
        let names: Vec<_> = group
            .files
            .iter()
            .map(|file| Path::new(&file.path).file_name().unwrap().to_owned())
            .collect();
        assert_eq!(names, ["a.png", "b.png", "c.jpg"]);
    }

    #[test]
    fn spec_68_a_folder_lists_at_most_the_limit_but_counts_all() {
        let project = tempfile::tempdir().unwrap();
        for index in 0..5 {
            std::fs::write(project.path().join(format!("{index}.png")), b"x").unwrap();
        }
        let settings = MediaSettings {
            folder_limit: 2,
            ..MediaSettings::default()
        };
        let text = format!("all in {}", project.path().display());
        let groups = find(&text, Path::new("/elsewhere"), &settings);
        assert_eq!(groups[0].files.len(), 2);
        assert_eq!(groups[0].total, 5);
    }

    #[test]
    fn spec_68_loose_images_and_listed_files_share_a_group_and_unlisted_code_is_left_out() {
        let project = tempfile::tempdir().unwrap();
        for name in ["shot.png", "resume.md", "main.rs", "clip.mp4"] {
            std::fs::write(project.path().join(name), b"abc").unwrap();
        }
        let text = "See shot.png, then (resume.md) and `main.rs`; also ./clip.mp4 and missing.png.";
        let mut media = settings();
        let defaults = find(text, project.path(), &media);
        assert_eq!(defaults[0].files.len(), 4);
        assert_eq!(defaults[0].files[2].kind, MediaKind::File);
        media.file_extensions.retain(|ext| ext != "rs");
        let groups = find(text, project.path(), &media);
        assert_eq!(groups.len(), 1);
        let kinds: Vec<_> = groups[0].files.iter().map(|file| file.kind).collect();
        assert_eq!(kinds, [MediaKind::Image, MediaKind::File, MediaKind::Video]);
        assert_eq!(groups[0].files[0].bytes, 3);
    }

    #[test]
    fn spec_68_a_path_named_twice_and_links_show_once_or_not_at_all() {
        let project = tempfile::tempdir().unwrap();
        std::fs::write(project.path().join("a.png"), b"x").unwrap();
        let text = "a.png and `a.png` and https://example.com/a.png";
        let groups = find(text, project.path(), &settings());
        assert_eq!(groups[0].files.len(), 1);
    }

    #[test]
    fn spec_75_links_file_urls_and_spaces_in_links_show_the_image() {
        let project = tempfile::tempdir().unwrap();
        let shots = project.path().join("my shots");
        std::fs::create_dir_all(&shots).unwrap();
        std::fs::write(shots.join("a.png"), b"x").unwrap();
        std::fs::write(project.path().join("b.png"), b"x").unwrap();
        std::fs::write(project.path().join("c.png"), b"x").unwrap();
        let url = format!(
            "file://{}",
            project
                .path()
                .join("c.png")
                .display()
                .to_string()
                .replace('\\', "/")
        );
        let url = if url.as_bytes().get(8) == Some(&b':') {
            url.replacen("file://", "file:///", 1)
        } else {
            url
        };
        let text = format!("See ![shot](<my shots/a.png>), [the other](b.png \"B\") and {url}.");
        let groups = find(&text, project.path(), &settings());
        let names: Vec<String> = groups[0]
            .files
            .iter()
            .map(|file| {
                Path::new(&file.path)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(names, ["a.png", "b.png", "c.png"]);
        assert_eq!(
            from_file_url("file:///C:/Users/a%20b/x.png").as_deref(),
            Some("C:/Users/a b/x.png")
        );
    }

    #[test]
    fn spec_75_show_media_shows_any_file_and_names_what_is_missing() {
        let project = tempfile::tempdir().unwrap();
        std::fs::write(project.path().join("notes.xyz"), b"x").unwrap();
        let (groups, missing) = show(
            &["notes.xyz".into(), "gone.png".into()],
            project.path(),
            &settings(),
        );
        assert_eq!(groups[0].files[0].kind, MediaKind::File);
        assert_eq!(missing, ["gone.png"]);
    }

    #[test]
    fn spec_68_a_diff_counts_its_lines_and_keeps_context() {
        let change = diff(
            "src/a.ts",
            Some("one\ntwo\nthree\n"),
            "one\n2\nthree\nfour\n",
        );
        assert_eq!((change.added, change.removed), (2, 1));
        assert!(change.patch.starts_with("@@"));
        assert!(change.patch.contains("\n-two\n+2\n three\n+four"));
        let new_file = diff("b.ts", None, "x\n");
        assert_eq!((new_file.added, new_file.removed), (1, 0));
    }

    #[test]
    fn spec_68_attachments_are_saved_apart_and_only_saved_files_are_accepted() {
        let home = tempfile::tempdir().unwrap();
        let one = save(home.path(), "Skärmbild 1.png", b"png", 1).unwrap();
        let two = save(home.path(), "Skärmbild 1.png", b"png", 1).unwrap();
        assert_ne!(one.path, two.path);
        assert!(one.path.ends_with("Skärmbild-1.png"));
        assert_eq!(one.kind, MediaKind::Image);
        assert!(is_saved(home.path(), &one));
        let outside = tempfile::NamedTempFile::new().unwrap();
        let stranger = MediaFile {
            path: outside.path().display().to_string(),
            kind: MediaKind::File,
            bytes: 0,
        };
        assert!(!is_saved(home.path(), &stranger));
        let big = vec![0; 1024 * 1024 + 1];
        assert!(matches!(
            save(home.path(), "big.png", &big, 1),
            Err(SaveError::TooLarge { .. })
        ));
        assert_eq!(safe_name("../../evil.exe"), "evil.exe");
    }
}
