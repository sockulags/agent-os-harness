//! Writes the backup. Threads may go on meanwhile: a conversation is taken up to its last whole
//! line, and every other file is replaced whole by its writer.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufWriter, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use harness_contracts::{BackupCheck, BackupSaved, LeftOut, ThreadMeta};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use super::{FORMAT, LIMITS, Limits, MANIFEST, Manifest, children_reporting, conversations, names};
use crate::storage::copies;
use crate::worktree::thread_origin;

/// What a backup would leave out although it exists nowhere else.
pub fn check(home: &Path) -> Result<BackupCheck, String> {
    let mut skipped = Vec::new();
    let loose = children_reporting(&home.join("scratch"), &mut skipped)
        .into_iter()
        .filter(|(_, path)| path.is_dir() && !children_reporting(path, &mut skipped).is_empty())
        .map(|(id, path)| LeftOut {
            title: std::fs::read(home.join("threads").join(&id).join("meta.json"))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<ThreadMeta>(&bytes).ok())
                .map_or(id, |meta| meta.title),
            path: path.display().to_string(),
        })
        .collect();
    if !skipped.is_empty() {
        return Err(skipped.join("\n"));
    }
    Ok(BackupCheck {
        unsaved: copies::unsaved(home)?,
        loose,
    })
}

struct Pack<W: Write + Seek> {
    zip: ZipWriter<W>,
    names: std::collections::HashSet<String>,
    files: u64,
    bytes: u64,
    skipped: Vec<String>,
    limits: &'static Limits,
}

fn failed(error: impl std::fmt::Display) -> String {
    format!("Could not write the backup: {error}")
}

/// Pictures, videos and archives do not get smaller.
fn packed_already(name: &str) -> bool {
    name.rsplit('.').next().is_some_and(|ending| {
        [
            "png", "jpg", "jpeg", "gif", "webp", "avif", "mp4", "webm", "mov", "m4v", "zip",
            "docx", "xlsx", "pptx", "mp3", "m4a", "ogg",
        ]
        .contains(&ending.to_ascii_lowercase().as_str())
    })
}

impl<W: Write + Seek> Pack<W> {
    fn start(&mut self, name: &str, size: u64) -> Result<(), String> {
        debug_assert!(names::classify(name).is_some(), "{name}");
        let method = if packed_already(name) {
            CompressionMethod::Stored
        } else {
            CompressionMethod::Deflated
        };
        let options = SimpleFileOptions::default()
            .compression_method(method)
            .large_file(size > u64::from(u32::MAX) / 2);
        self.zip.start_file(name, options).map_err(failed)?;
        self.files += 1;
        Ok(())
    }

    fn document(&mut self, name: &str, bytes: &[u8]) -> Result<(), String> {
        self.names.insert(name.to_lowercase());
        self.start(name, bytes.len() as u64)?;
        self.zip.write_all(bytes).map_err(failed)?;
        self.bytes += bytes.len() as u64;
        Ok(())
    }

    /// A small file that must read well, or the backup says that it is missing.
    fn checked(
        &mut self,
        home: &Path,
        name: &str,
        check: impl FnOnce(&[u8]) -> Result<Option<Vec<u8>>, String>,
    ) -> Result<bool, String> {
        let bytes = match std::fs::read(home.join(name)) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(false),
            Err(error) => {
                self.skipped.push(format!("{name} cannot be read: {error}"));
                return Ok(false);
            }
        };
        if bytes.len() as u64 > self.limits.document {
            self.skipped.push(format!("{name} is too large."));
            return Ok(false);
        }
        match check(&bytes) {
            Ok(changed) => {
                self.document(name, changed.as_deref().unwrap_or(&bytes))?;
                Ok(true)
            }
            Err(error) => {
                self.skipped.push(format!("{name} is damaged: {error}"));
                Ok(false)
            }
        }
    }

    fn metadata(&mut self, path: &Path) -> Option<std::fs::Metadata> {
        match path.symlink_metadata() {
            Ok(data) => Some(data),
            Err(error) if error.kind() == ErrorKind::NotFound => None,
            Err(error) => {
                self.skipped
                    .push(format!("{} cannot be read: {error}", path.display()));
                None
            }
        }
    }

    /// Every plain file below a folder. Links are not followed and Git's own data stays out.
    fn folder(&mut self, folder: &Path, name: &str) -> Result<(), String> {
        for (child, path) in children_reporting(folder, &mut self.skipped) {
            let name = format!("{name}/{child}");
            let Some(data) = self.metadata(&path) else {
                continue;
            };
            if data.is_symlink() || child == ".git" {
                continue;
            }
            if data.is_dir() {
                self.folder(&path, &name)?;
                continue;
            }
            // Attachments and packages lie in a folder of their own.
            if !data.is_file() || name.split('/').count() < 3 {
                continue;
            }
            if names::classify(&name).is_none() || !self.names.insert(name.to_lowercase()) {
                self.skipped.push(format!(
                    "{} has a name that not every system takes.",
                    path.display()
                ));
                continue;
            }
            self.file(&path, &name, data.len())?;
        }
        Ok(())
    }

    fn file(&mut self, path: &Path, name: &str, size: u64) -> Result<(), String> {
        let mut file = match File::open(path) {
            Ok(file) => file,
            // Deleted since the folder was read.
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
            Err(error) => {
                self.skipped
                    .push(format!("{} cannot be read: {error}", path.display()));
                return Ok(());
            }
        };
        self.start(name, size)?;
        let copied = std::io::copy(&mut (&mut file).take(size), &mut self.zip)
            .map_err(|error| format!("Could not copy {}: {error}", path.display()))?;
        self.bytes += copied;
        self.room()
    }

    fn room(&self) -> Result<(), String> {
        self.limits
            .check(self.files + 1, self.bytes, u64::MAX)
            .map_err(|problem| format!("Harness has too much data for one backup. {problem}"))
    }

    /// The ledger is checked while it is copied to a file beside it, so a damaged conversation
    /// never gets halfway into the backup. False when it was left out.
    fn conversation(&mut self, home: &Path, meta: &ThreadMeta) -> Result<bool, String> {
        let folder = home.join("threads").join(&meta.id);
        let name = |file: &str| format!("threads/{}/{file}", meta.id);
        let mut whole = tempfile::tempfile().map_err(failed)?;
        let copied = File::open(folder.join("ledger.jsonl"))
            .and_then(|file| file.metadata().map(|data| file.take(data.len())))
            .map_err(|error| error.to_string())
            .and_then(|file| {
                let mut out = BufWriter::new(&mut whole);
                conversations::copy_lines(file, &mut out, |_, _| Ok(None))?;
                out.flush().map_err(|error| error.to_string())
            });
        if let Err(error) = copied {
            if !matches!(folder.try_exists(), Ok(false)) {
                self.skipped
                    .push(format!("The conversation “{}”: {error}.", meta.title));
            }
            return Ok(false);
        }
        let size = whole.stream_position().map_err(failed)?;
        whole.rewind().map_err(failed)?;
        self.document(
            &name("meta.json"),
            &serde_json::to_vec_pretty(meta).map_err(failed)?,
        )?;
        self.start(&name("ledger.jsonl"), size)?;
        self.bytes += std::io::copy(&mut whole, &mut self.zip).map_err(failed)?;
        self.checked(home, &name("waiting.json"), |bytes| {
            json::<harness_contracts::WaitingInbox>(bytes)
        })?;
        self.room()?;
        Ok(true)
    }
}

fn json<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<Option<Vec<u8>>, String> {
    serde_json::from_slice::<T>(bytes)
        .map(|_| None)
        .map_err(|error| error.to_string())
}

/// Every conversation that opens here. The others are named, since they are missing.
fn conversations<W: Write + Seek>(
    pack: &mut Pack<W>,
    home: &Path,
) -> Result<(u32, BTreeMap<String, String>), String> {
    let mut count = 0;
    let mut origins = BTreeMap::new();
    for (id, folder) in children_reporting(&home.join("threads"), &mut pack.skipped) {
        if !names::plain_id(&id) || !pack.metadata(&folder).is_some_and(|data| data.is_dir()) {
            continue;
        }
        let meta = std::fs::read(folder.join("meta.json"))
            .map_err(|error| error.to_string())
            .and_then(|bytes| {
                serde_json::from_slice::<ThreadMeta>(&bytes).map_err(|error| error.to_string())
            })
            .and_then(|meta| {
                if meta.id == id && crate::clock::parse_utc_millis(&meta.created_at).is_some() {
                    Ok(meta)
                } else {
                    Err("it has the wrong number or date".into())
                }
            });
        let meta = match meta {
            Ok(meta) => meta,
            // A new thread has its folder a moment before its description.
            Err(_) if matches!(folder.join("meta.json").try_exists(), Ok(false)) => continue,
            Err(error) => {
                pack.skipped
                    .push(format!("The conversation {id}: {error}."));
                continue;
            }
        };
        if pack.conversation(home, &meta)? {
            count += 1;
            let origin = meta
                .project
                .as_deref()
                .map(Path::new)
                .and_then(thread_origin);
            if let Some(origin) = origin.as_deref().and_then(Path::to_str) {
                origins.insert(meta.id, origin.to_owned());
            }
        }
    }
    Ok((count, origins))
}

fn write<W: Write + Seek>(home: &Path, to: W) -> Result<(W, u64, u32, Vec<String>), String> {
    let mut pack = Pack {
        zip: ZipWriter::new(to),
        names: Default::default(),
        files: 0,
        bytes: 0,
        skipped: Vec::new(),
        limits: &LIMITS,
    };
    pack.checked(home, "settings.json", |_| {
        crate::settings::load_from(&home.join("settings.json")).map(|_| None)
    })?;
    pack.checked(home, "theme.json", json::<serde_json::Value>)?;
    pack.checked(home, "preferences.md", |bytes| {
        std::str::from_utf8(bytes)
            .map(|_| None)
            .map_err(|error| error.to_string())
    })?;
    pack.checked(home, "automations.json", |bytes| {
        let mut all: harness_contracts::Automations =
            serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        // They wake threads by themselves.
        all.watches.clear();
        serde_json::to_vec_pretty(&all)
            .map(Some)
            .map_err(|error| error.to_string())
    })?;
    pack.checked(
        home,
        "projects.json",
        json::<Vec<harness_contracts::Project>>,
    )?;
    let mut packages = Default::default();
    pack.checked(home, "skill-library.json", |bytes| {
        packages = crate::skills::transfer::packages(bytes)?;
        Ok(None)
    })?;
    for package in packages {
        let folder = home.join("packages").join(&package);
        pack.folder(&folder, &format!("packages/{package}"))?;
    }
    pack.folder(&home.join("skills"), "skills")?;
    for (key, _) in children_reporting(&home.join("project-memory"), &mut pack.skipped) {
        if names::plain_id(&key) {
            let name = |file: &str| format!("project-memory/{key}/{file}");
            pack.checked(
                home,
                &name("decisions.json"),
                json::<harness_contracts::ProjectMemory>,
            )?;
            pack.checked(
                home,
                &name("map-choice.json"),
                json::<harness_contracts::MapStatus>,
            )?;
        }
    }
    // Conversations before attachments: an attachment is saved before a message names it.
    let (count, origins) = conversations(&mut pack, home)?;
    pack.folder(&home.join("media"), "media")?;
    pack.folder(&home.join("project-files"), "project-files")?;
    let manifest = Manifest {
        format: FORMAT,
        harness_version: harness_contracts::VERSION.into(),
        created_at: crate::clock::now_utc(),
        home: home.display().to_string(),
        files: pack.files,
        bytes: pack.bytes,
        origins,
        skills_off: crate::skills::transfer::folders_off(home),
    };
    let (files, bytes) = (pack.files, pack.bytes);
    pack.document(
        MANIFEST,
        &serde_json::to_vec_pretty(&manifest).map_err(failed)?,
    )?;
    let mut to = pack.zip.finish().map_err(failed)?;
    let size = to.seek(SeekFrom::End(0)).map_err(failed)?;
    LIMITS
        .check(files, bytes, size)
        .map_err(|problem| format!("This data does not fit in a backup. {problem}"))?;
    Ok((to, size, count, pack.skipped))
}

/// Saves a backup of `home` as `target`. The file has its final name only once it is complete.
pub fn export(home: &Path, target: &Path) -> Result<BackupSaved, String> {
    let folder = target.parent().ok_or("Choose a file.")?;
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| PathBuf::from(path));
    if real(folder).starts_with(real(home)) {
        return Err(
            "Choose a folder outside Harness's own. A backup there would be lost with it.".into(),
        );
    }
    let mut unfinished = tempfile::Builder::new()
        .prefix(".harness-backup-")
        .suffix(".unfinished")
        .tempfile_in(folder)
        .map_err(failed)?;
    let (writer, bytes, conversations, skipped) =
        write(home, BufWriter::new(unfinished.as_file_mut()))?;
    writer
        .into_inner()
        .map_err(failed)?
        .sync_all()
        .map_err(failed)?;
    unfinished.persist(target).map_err(failed)?;
    Ok(BackupSaved {
        path: target.display().to_string(),
        bytes,
        conversations,
        skipped,
    })
}
