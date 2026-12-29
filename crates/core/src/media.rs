//! Spec 68: the images, videos, files and diffs a thread shows, and the files the user attaches.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use harness_acp::schema as acp;
use harness_contracts::{FileDiff, MediaFile, MediaGroup, MediaKind, MediaSettings};

const IMAGES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];
const VIDEOS: &[&str] = &["mp4", "webm", "mov", "m4v"];

mod mentions;
mod shape;
pub use mentions::{find, show};
pub use shape::shape;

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

pub(crate) fn file(path: PathBuf) -> Option<MediaFile> {
    let bytes = std::fs::metadata(&path).ok()?.len();
    Some(MediaFile {
        kind: kind_of(&path),
        shape: shape(&path),
        path: path.display().to_string(),
        bytes,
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

/// Saves a file the user attached, or an image the agent sent, in its own folder under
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
        shape: shape(&path),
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
    use super::mentions::from_file_url;
    use super::*;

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
            &MediaSettings::default(),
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
        let mut media = MediaSettings::default();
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
        let groups = find(text, project.path(), &MediaSettings::default());
        assert_eq!(groups[0].files.len(), 1);
    }

    #[test]
    fn spec_101_a_comparison_names_the_pictures_it_draws() {
        let project = tempfile::tempdir().unwrap();
        for name in ["old page.png", "new.png"] {
            std::fs::write(project.path().join(name), b"x").unwrap();
        }
        let text = "The menu is calmer.\n\n```difference\n{\"title\":\"Uses `Menu`\",\"before\":{\"image\":\"old page.png\"},\"after\":{\"image\":\"./new.png\"}}\n```\n\nDone.";
        let groups = find(text, project.path(), &MediaSettings::default());
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].files.len(), 2);
        let broken = "```difference\n{\"before\":\n```";
        assert!(find(broken, project.path(), &MediaSettings::default()).is_empty());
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
        let groups = find(&text, project.path(), &MediaSettings::default());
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
            &MediaSettings::default(),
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
            shape: None,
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
