//! The files the user opens and edits beside a thread. Only text files inside the thread's own
//! folder, and never over changes the user has not seen.

use std::fs;
use std::path::{Component, Path, PathBuf};

use harness_contracts::{FileSave, ThreadFile};
use sha2::{Digest, Sha256};

use crate::ledger::ThreadStore;

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_PICTURE: u64 = 10 * 1024 * 1024;
const MAX_PRESENTATION: u64 = 100 * 1024 * 1024;
const MAX_FILES: usize = 20_000;

fn folder(store: &ThreadStore, id: &str) -> Result<PathBuf, String> {
    let meta = store.meta(id).map_err(|error| error.to_string())?;
    let project = meta.project.ok_or("This thread has no folder.")?;
    Ok(PathBuf::from(project))
}

pub(crate) fn root(store: &ThreadStore, id: &str) -> Result<PathBuf, String> {
    folder(store, id)?
        .canonicalize()
        .map_err(|error| format!("The thread's folder cannot be opened: {error}"))
}

/// The file `path` names, and its path from the folder. Links that lead out of it are refused. The
/// user's saved slide styles are the only files elsewhere, and go by their whole path.
fn locate(root: &Path, path: &str) -> Result<(PathBuf, String), String> {
    let home = crate::paths::harness_home();
    if let Some(style) = home.and_then(|home| crate::slide_style::named(&home, path)) {
        return Ok((style, path.to_owned()));
    }
    let file = root
        .join(path)
        .canonicalize()
        .map_err(|_| format!("There is no file named {path} in the thread's folder."))?;
    let inside = file
        .strip_prefix(root)
        .map_err(|_| "This file is outside the thread's folder.")?;
    let parts: Vec<_> = inside
        .components()
        .filter_map(|part| match part {
            Component::Normal(name) => Some(name.to_string_lossy()),
            _ => None,
        })
        .collect();
    if parts.iter().any(|part| part.eq_ignore_ascii_case(".git")) {
        return Err("Git's own files cannot be opened here.".into());
    }
    let inside = parts.join("/");
    if !file.is_file() {
        return Err(format!("{path} is not a file."));
    }
    Ok((file, inside))
}

fn stamp(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub(crate) fn open(file: &Path, path: String) -> Result<ThreadFile, String> {
    let size = fs::metadata(file).map_err(|error| error.to_string())?.len();
    if size > MAX_BYTES {
        return Err("This file is larger than 2 MB. Open it in another app.".into());
    }
    let bytes = fs::read(file).map_err(|error| format!("Cannot read {path}: {error}"))?;
    let stamp = stamp(&bytes);
    match String::from_utf8(bytes) {
        Ok(text) if !text.contains('\0') => Ok(ThreadFile { path, text, stamp }),
        _ => Err("This is not a text file. Open it in another app.".into()),
    }
}

pub fn read(store: &ThreadStore, id: &str, path: &str) -> Result<ThreadFile, String> {
    read_in(&root(store, id)?, path)
}

pub(crate) fn read_in(root: &Path, path: &str) -> Result<ThreadFile, String> {
    let (file, inside) = locate(root, path)?;
    open(&file, inside)
}

/// A picture that a page in the folder uses, as an address that holds the picture itself.
pub fn picture(store: &ThreadStore, id: &str, path: &str) -> Result<String, String> {
    picture_in(&root(store, id)?, path)
}

pub(crate) fn picture_in(root: &Path, path: &str) -> Result<String, String> {
    use base64::Engine;
    let (file, inside) = locate(root, path)?;
    let kind = match file
        .extension()
        .map(|kind| kind.to_string_lossy().to_lowercase())
        .as_deref()
    {
        Some("png") => "png",
        Some("jpg" | "jpeg") => "jpeg",
        Some("gif") => "gif",
        Some("webp") => "webp",
        Some("avif") => "avif",
        Some("svg") => "svg+xml",
        _ => return Err(format!("{inside} is not a picture.")),
    };
    if fs::metadata(&file)
        .map_err(|error| error.to_string())?
        .len()
        > MAX_PICTURE
    {
        return Err(format!("{inside} is larger than 10 MB."));
    }
    let bytes = fs::read(&file).map_err(|error| format!("Cannot read {inside}: {error}"))?;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:image/{kind};base64,{data}"))
}

/// Where a film or a sound in the folder lies, so that it can be played from there in parts.
pub fn playable(store: &ThreadStore, id: &str, path: &str) -> Result<PathBuf, String> {
    let (file, inside) = locate(&root(store, id)?, path)?;
    let kind = file
        .extension()
        .map(|kind| kind.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if PLAYED.contains(&kind.as_str()) {
        Ok(file)
    } else {
        Err(format!("{inside} is not a video or a sound."))
    }
}

const PLAYED: &[&str] = &["mp4", "webm", "mov", "mp3", "wav", "m4a"];

/// A PowerPoint file, as base64. What is in it is read in the front, which cannot run it.
pub fn presentation(store: &ThreadStore, id: &str, path: &str) -> Result<String, String> {
    use base64::Engine;
    let (file, inside) = locate(&root(store, id)?, path)?;
    if !inside.to_lowercase().ends_with(".pptx") {
        return Err(format!("{inside} is not a PowerPoint file."));
    }
    let size = fs::metadata(&file)
        .map_err(|error| error.to_string())?
        .len();
    if size > MAX_PRESENTATION {
        return Err(format!("{inside} is larger than 100 MB."));
    }
    let bytes = fs::read(&file).map_err(|error| format!("Cannot read {inside}: {error}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Pictures, film, sound and exports. Never something that a program or an agent would run.
const MEDIA: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "mp4", "webm", "mov", "mp3", "wav", "m4a",
    "pdf", "pptx",
];
const MAX_MEDIA: usize = 100 * 1024 * 1024;

/// Puts a new file in the folder and says what it came to be called. Nothing is written over:
/// `shop.png` becomes `shop-2.png` when the first name is taken.
pub fn add_media(
    store: &ThreadStore,
    id: &str,
    path: &str,
    bytes: &[u8],
) -> Result<String, String> {
    let new = NewFile::at(path)?;
    if !MEDIA.contains(&new.kind.to_lowercase().as_str()) {
        return Err(format!("A .{} file cannot be added here.", new.kind));
    }
    if bytes.len() > MAX_MEDIA {
        return Err("The file is larger than 100 MB.".into());
    }
    let folder = new.folder(&root(store, id)?)?;
    for count in 1..10_000 {
        let name = if count == 1 {
            format!("{}.{}", new.stem, new.kind)
        } else {
            format!("{}-{count}.{}", new.stem, new.kind)
        };
        if let Some(path) = new.write(&folder, &name, bytes)? {
            return Ok(path);
        }
    }
    Err(format!("{path} has too many copies already."))
}

/// Puts new slides in the folder. A file with that name already there stays as it is.
pub fn create_slides(
    store: &ThreadStore,
    id: &str,
    path: &str,
    text: &str,
) -> Result<String, String> {
    let new = NewFile::at(path)?;
    if !path.to_lowercase().ends_with(".slides.html") {
        return Err(format!("{path} is not a slides file."));
    }
    if text.len() as u64 > MAX_BYTES {
        return Err("The slides would be larger than 2 MB, so they were not saved.".into());
    }
    let folder = new.folder(&root(store, id)?)?;
    new.write(
        &folder,
        &format!("{}.{}", new.stem, new.kind),
        text.as_bytes(),
    )?
    .ok_or_else(|| format!("There is already a file named {path}."))
}

/// Where a file that does not exist yet goes in the thread's folder.
struct NewFile<'a> {
    path: &'a str,
    parent: &'a Path,
    stem: String,
    kind: String,
}

impl<'a> NewFile<'a> {
    fn at(path: &'a str) -> Result<Self, String> {
        let wanted = Path::new(path);
        let plain = wanted.components().all(
            |part| matches!(part, Component::Normal(name) if !name.to_string_lossy().starts_with('.')),
        );
        let (Some(stem), Some(kind)) = (wanted.file_stem(), wanted.extension()) else {
            return Err(format!("{path} has no file name."));
        };
        if !plain || path.contains([':', '\\']) {
            return Err("This file is outside the thread's folder.".into());
        }
        Ok(Self {
            path,
            parent: wanted.parent().unwrap_or(Path::new("")),
            stem: stem.to_string_lossy().into_owned(),
            kind: kind.to_string_lossy().into_owned(),
        })
    }

    fn failed(&self, error: std::io::Error) -> String {
        format!("Cannot save {}: {error}", self.path)
    }

    /// A link on the way must not lead out of the folder, and the folders are made one by one.
    fn folder(&self, root: &Path) -> Result<PathBuf, String> {
        let mut folder = root.to_path_buf();
        for part in self.parent.components() {
            folder.push(part);
            if !folder.exists() {
                fs::create_dir(&folder).map_err(|error| self.failed(error))?;
            }
            let real = folder.canonicalize().map_err(|error| self.failed(error))?;
            if !real.starts_with(root) {
                return Err("This file is outside the thread's folder.".into());
            }
        }
        Ok(folder)
    }

    /// The path the file got, or `None` when the name is taken.
    fn write(&self, folder: &Path, name: &str, bytes: &[u8]) -> Result<Option<String>, String> {
        use std::io::Write;
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(folder.join(name))
        {
            Ok(mut file) => {
                file.write_all(bytes).map_err(|error| self.failed(error))?;
                let path = self.parent.join(name);
                Ok(Some(path.to_string_lossy().replace('\\', "/")))
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(None),
            Err(error) => Err(self.failed(error)),
        }
    }
}

/// Writes `text` if the file still holds what `stamp` names.
pub fn save(
    store: &ThreadStore,
    id: &str,
    path: &str,
    text: &str,
    seen: &str,
) -> Result<FileSave, String> {
    if text.len() as u64 > MAX_BYTES {
        return Err("The file would be larger than 2 MB, so it was not saved.".into());
    }
    let (file, inside) = locate(&root(store, id)?, path)?;
    let now = open(&file, inside)?;
    if now.stamp != seen {
        return Ok(FileSave::Changed { file: now });
    }
    if now.text != text {
        let failed = |error: std::io::Error| format!("Cannot save {path}: {error}");
        let permissions = fs::metadata(&file).map_err(failed)?.permissions();
        if permissions.readonly() {
            return Err(format!("{path} is read-only."));
        }
        crate::atomic::replace(&file, text.as_bytes(), true).map_err(failed)?;
        // The file that takes its place starts with the rights of a temporary one.
        #[cfg(unix)]
        fs::set_permissions(&file, permissions).map_err(failed)?;
    }
    Ok(FileSave::Saved {
        stamp: stamp(text.as_bytes()),
    })
}

/// The files the user can pick from, without what Git ignores.
pub fn list(store: &ThreadStore, id: &str) -> Result<Vec<String>, String> {
    // Git on Windows does not start in a canonical path.
    let root = folder(store, id)?;
    let known = crate::worktree::git(
        &root,
        &[
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "-z",
        ],
    );
    let mut files: Vec<String> = match known {
        Ok(known) => known
            .split_terminator('\0')
            .filter(|path| root.join(path).is_file())
            .take(MAX_FILES)
            .map(str::to_owned)
            .collect(),
        Err(_) => walk(&root),
    };
    files.sort();
    files.dedup();
    Ok(files)
}

/// A folder without Git: its files, level by level, without hidden and installed ones.
fn walk(root: &Path) -> Vec<String> {
    let mut files = Vec::new();
    let mut folders = std::collections::VecDeque::from([PathBuf::new()]);
    while let Some(folder) = folders.pop_front() {
        let Ok(entries) = fs::read_dir(root.join(&folder)) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = folder.join(&name);
            if kind.is_file() {
                files.push(path.to_string_lossy().replace('\\', "/"));
            } else if kind.is_dir()
                && !name.starts_with('.')
                && name != "node_modules"
                && name != "target"
            {
                folders.push_back(path);
            }
            if files.len() == MAX_FILES {
                return files;
            }
        }
    }
    files
}

#[cfg(test)]
mod tests;
