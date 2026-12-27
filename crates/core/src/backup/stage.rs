//! Unpacks a backup into a folder of its own in the Harness home and checks all of it there.
//! The archive is untrusted. Nothing of the user's is read or changed because of it.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

use harness_contracts::{
    ImportNames, ImportPreview, ImportState, MapStatus, Project, ProjectMemory, ScheduledThread,
    ThreadMeta,
};
use zip::{CompressionMethod, ZipArchive};

use super::conversations::Adapt;
use super::names::{Kind, classify};
use super::{FORMAT, LIMITS, Limits, Lock, MANIFEST, Manifest, STAGING, compare, schedules};
use crate::skills::transfer;

/// A checked backup that waits for the user's choices. Dropping it removes the folder.
pub struct Staged {
    // Declared first, so the folder is gone before the lock is.
    pub(super) folder: tempfile::TempDir,
    _lock: Lock,
    pub(super) conversations: Vec<ThreadMeta>,
    pub(super) schedules: Vec<ScheduledThread>,
    pub(super) projects: Vec<Project>,
    pub(super) skills: transfer::Incoming,
    pub(super) theme: bool,
}

type Archive = ZipArchive<BufReader<File>>;

fn incomplete(_: impl std::fmt::Display) -> String {
    "This is not a complete Harness backup.".into()
}

fn refused(reason: impl std::fmt::Display) -> String {
    format!("Harness does not accept this backup. {reason}")
}

fn read_manifest(archive: &mut Archive, limits: &Limits) -> Result<Manifest, String> {
    let mut bytes = Vec::new();
    archive
        .by_name(MANIFEST)
        .map_err(incomplete)?
        .take(limits.document + 1)
        .read_to_end(&mut bytes)
        .map_err(incomplete)?;
    if bytes.len() as u64 > limits.document {
        return Err(refused("Its description is too large."));
    }
    // The format decides whether the rest of the description can be understood.
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Head {
        format: u32,
        harness_version: String,
    }
    let head: Head = serde_json::from_slice(&bytes).map_err(incomplete)?;
    if head.format > FORMAT {
        let version: String = head.harness_version.chars().take(40).collect();
        return Err(format!(
            "A newer Harness ({version}) made this backup. Update Harness here first."
        ));
    }
    let manifest: Manifest = serde_json::from_slice(&bytes).map_err(incomplete)?;
    if manifest.format == 0 || crate::clock::parse_utc_millis(&manifest.created_at).is_none() {
        return Err(incomplete(""));
    }
    Ok(manifest)
}

/// Checks every name and the promised sizes before a single file is written.
fn check_entries(archive: &mut Archive, packed: u64, limits: &Limits) -> Result<(), String> {
    if archive.has_duplicate_names() {
        return Err(refused("It holds the same file twice."));
    }
    limits
        .check(archive.len() as u64, 0, packed)
        .map_err(refused)?;
    let mut seen = BTreeSet::new();
    let mut bytes = 0u64;
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).map_err(incomplete)?;
        let name = entry.name().map_err(incomplete)?.into_owned();
        let kind = entry.unix_mode().unwrap_or(0o100_000) & 0o170_000;
        if classify(&name).is_none() || entry.is_dir() || !matches!(kind, 0 | 0o100_000) {
            let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
            return Err(refused(format!("It holds something else: {name}")));
        }
        if entry.encrypted()
            || !matches!(
                entry.compression(),
                CompressionMethod::Stored | CompressionMethod::Deflated
            )
        {
            return Err(refused("It is packed in a way Harness does not use."));
        }
        // Windows and macOS see these as one file.
        if !seen.insert(name.to_lowercase()) {
            return Err(refused("It holds the same file twice."));
        }
        bytes = bytes.saturating_add(entry.size());
    }
    // A file cannot also be the folder of another one.
    if seen.iter().any(|name| {
        name.match_indices('/')
            .any(|(at, _)| seen.contains(&name[..at]))
    }) {
        return Err(refused("A file and a folder have the same name."));
    }
    limits
        .check(archive.len() as u64, bytes, packed)
        .map_err(refused)
}

/// Unpacks one entry, and never more of it than its header promised.
fn unpack(archive: &mut Archive, index: usize, stage: &Path) -> Result<(String, u64), String> {
    let mut entry = archive.by_index(index).map_err(incomplete)?;
    let name = entry.name().map_err(incomplete)?.into_owned();
    let size = entry.size();
    let target = name
        .split('/')
        .fold(stage.to_owned(), |path, part| path.join(part));
    let write = |error: std::io::Error| format!("Could not unpack the backup: {error}");
    std::fs::create_dir_all(target.parent().unwrap_or(stage)).map_err(write)?;
    let mut file = BufWriter::new(File::create_new(&target).map_err(write)?);
    let mut buffer = vec![0; 64 * 1024];
    let mut unpacked = 0u64;
    loop {
        // Reading fails here on a wrong checksum.
        let count = entry.read(&mut buffer).map_err(incomplete)?;
        if count == 0 {
            break;
        }
        unpacked += count as u64;
        if unpacked > size {
            return Err(refused("A file is larger than it says."));
        }
        file.write_all(&buffer[..count]).map_err(write)?;
    }
    file.flush().map_err(write)?;
    if unpacked != size {
        return Err(incomplete(""));
    }
    Ok((name, size))
}

fn document(path: &Path, limits: &Limits) -> Result<Vec<u8>, String> {
    let size = path.metadata().map_err(|error| error.to_string())?.len();
    if size > limits.document {
        return Err("it is too large".into());
    }
    std::fs::read(path).map_err(|error| error.to_string())
}

fn parse<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    serde_json::from_slice(bytes).map_err(|error| error.to_string())
}

/// Checks a conversation's files and rewrites them for this computer.
fn conversation(
    folder: &Path,
    id: &str,
    adapt: &Adapt,
    origin: Option<&str>,
    limits: &Limits,
) -> Result<(ThreadMeta, bool), String> {
    let bytes = document(&folder.join("meta.json"), limits)?;
    let meta = adapt.meta(id, &bytes, origin)?;
    let lowered = parse::<ThreadMeta>(&bytes)?.trust != meta.trust;
    let text = serde_json::to_vec_pretty(&meta).map_err(|error| error.to_string())?;
    let write = |error: std::io::Error| error.to_string();
    let ledger = folder.join("ledger.jsonl");
    let from = File::open(&ledger).map_err(write)?;
    let adapted = folder.join("ledger.new");
    let mut to = BufWriter::new(File::create_new(&adapted).map_err(write)?);
    adapt.ledger(from, &mut to)?;
    to.into_inner()
        .map_err(|error| error.to_string())?
        .sync_all()
        .map_err(write)?;
    std::fs::rename(&adapted, &ledger).map_err(write)?;
    let waiting = folder.join("waiting.json");
    if waiting.exists() {
        let bytes = adapt.waiting(&document(&waiting, limits)?)?;
        crate::atomic::replace(&waiting, &bytes, true).map_err(write)?;
    }
    crate::atomic::replace(&folder.join("meta.json"), &text, true).map_err(write)?;
    Ok((meta, lowered))
}

/// Opens a backup for import. Nothing on this computer has changed when it returns.
pub fn open(home: &Path, file: &Path) -> Result<(Staged, ImportPreview), String> {
    open_within(home, file, &LIMITS)
}

pub(super) fn open_within(
    home: &Path,
    file: &Path,
    limits: &Limits,
) -> Result<(Staged, ImportPreview), String> {
    let source = File::open(file).map_err(|error| format!("Could not open the backup: {error}"))?;
    let packed = source.metadata().map_err(incomplete)?.len();
    let mut archive = ZipArchive::new(BufReader::new(source)).map_err(incomplete)?;
    let manifest = read_manifest(&mut archive, limits)?;
    check_entries(&mut archive, packed, limits)?;
    // Two files in the same bytes, or a file that the list of contents does not name.
    archive
        .validate_header_consistency()
        .map_err(|_| refused("Its list of contents does not match what it holds."))?;

    let lock = super::lock(home)?;
    for left in super::leftovers(home) {
        let _ = std::fs::remove_dir_all(left);
    }
    let folder = tempfile::Builder::new()
        .prefix(STAGING)
        .tempdir_in(home)
        .map_err(|error| format!("Could not unpack the backup: {error}"))?;
    let stage = folder.path();
    let mut names = Vec::new();
    let mut bytes = 0;
    for index in 0..archive.len() {
        let (name, size) = unpack(&mut archive, index, stage)?;
        if name != MANIFEST {
            bytes += size;
            names.push(name);
        }
    }
    if (names.len() as u64, bytes) != (manifest.files, manifest.bytes) {
        return Err(incomplete(""));
    }

    let own = crate::settings::load_from(&home.join("settings.json"))?;
    let trust = own.threads.default_trust;
    let adapt = Adapt::new(&manifest.home, home, trust);
    let newer = newer(&manifest.harness_version, harness_contracts::VERSION);
    let damaged = |name: &str, error: String| {
        if newer {
            format!(
                "Harness {} made this backup and this version cannot read all of it. Update Harness here first.",
                manifest.harness_version
            )
        } else {
            refused(format!("{name}: {error}"))
        }
    };
    let mut threads: BTreeMap<String, u8> = BTreeMap::new();
    let mut rows = Vec::new();
    let mut projects = Vec::new();
    for name in &names {
        let path = stage.join(name);
        let mut check = || -> Result<(), String> {
            match classify(name).ok_or("it is not part of a backup")? {
                Kind::Meta(id) => *threads.entry(id.into()).or_default() |= 1,
                Kind::Ledger(id) => *threads.entry(id.into()).or_default() |= 2,
                Kind::Waiting(id) => *threads.entry(id.into()).or_default() |= 0,
                Kind::Schedules => rows = schedules::read(&document(&path, limits)?)?,
                Kind::Projects => projects = super::projects::read(&document(&path, limits)?)?,
                Kind::Preferences => {
                    String::from_utf8(document(&path, limits)?).map_err(|e| e.to_string())?;
                }
                Kind::Settings => {
                    document(&path, limits)?;
                    crate::settings::load_from(&path)?;
                }
                Kind::Memory if name.ends_with("decisions.json") => {
                    parse::<ProjectMemory>(&document(&path, limits)?)?;
                }
                Kind::Memory => {
                    parse::<MapStatus>(&document(&path, limits)?)?;
                }
                Kind::SkillLibrary | Kind::Theme => {
                    document(&path, limits)?;
                }
                Kind::Manifest | Kind::Skill | Kind::Package | Kind::Media | Kind::ProjectFile => {}
            }
            Ok(())
        };
        check().map_err(|error| damaged(name, error))?;
    }
    let skills = transfer::read(stage, manifest.skills_off)
        .map_err(|error| damaged("skill-library.json", error))?;

    let mut conversations = Vec::new();
    let (mut kept, mut lowered) = (0, 0);
    let mut missing = BTreeSet::new();
    for (id, parts) in &threads {
        let folder = stage.join("threads").join(id);
        let origin = manifest.origins.get(id).map(String::as_str);
        let (meta, less) = if *parts == 3 {
            conversation(&folder, id, &adapt, origin, limits)
        } else {
            Err("a part is missing".into())
        }
        .map_err(|error| damaged(&format!("conversation {id}"), error))?;
        if exists(&home.join("threads").join(id)) {
            kept += 1;
            continue;
        }
        lowered += u32::from(less);
        if let Some(project) = meta
            .project
            .as_ref()
            .filter(|path| !Path::new(path).is_dir())
        {
            missing.insert(project.clone());
        }
        conversations.push(meta);
    }

    let theme = std::fs::read(stage.join("theme.json")).is_ok_and(|bytes| compare::theme(&bytes));
    let difference = compare::settings(home, stage)?;
    let theme_state = if theme {
        state(&stage.join("theme.json"), &home.join("theme.json"))
    } else {
        ImportState::Nothing
    };
    let settings_state = match &difference {
        Some(found) if found.ordinary() && found.has_own => ImportState::Different,
        Some(found) if found.ordinary() => ImportState::New,
        _ => ImportState::Nothing,
    };
    let text = stage.join("preferences.md");
    let preferences = match state(&text, &home.join("preferences.md")) {
        ImportState::New if std::fs::read(&text).is_ok_and(|text| text.trim_ascii().is_empty()) => {
            ImportState::Nothing
        }
        found => found,
    };
    let preview = ImportPreview {
        file: file.display().to_string(),
        created_at: manifest.created_at,
        harness_version: manifest.harness_version,
        new_conversations: conversations.len() as u32,
        kept_conversations: kept,
        missing_folders: missing.into_iter().collect(),
        lowered_trust: lowered,
        settings: match (settings_state, theme_state) {
            (ImportState::Different, _) | (_, ImportState::Different) => ImportState::Different,
            (ImportState::New, _) | (_, ImportState::New) => ImportState::New,
            _ => ImportState::Nothing,
        },
        guarded: difference
            .as_ref()
            .map(|found| found.guarded())
            .unwrap_or_default(),
        approved_projects: difference.map_or(0, |found| found.approved_projects),
        preferences,
        preferences_text: (preferences != ImportState::Nothing)
            .then(|| std::fs::read_to_string(&text).unwrap_or_default()),
        schedules: if rows.is_empty() {
            ImportNames::default()
        } else {
            schedules::compare(&crate::automations::load(home)?, &rows)
        },
        skills: skills.compare(home)?,
    };
    Ok((
        Staged {
            folder,
            _lock: lock,
            conversations,
            schedules: rows,
            projects,
            skills,
            theme,
        },
        preview,
    ))
}

/// Also true for a link that leads nowhere.
pub(super) fn exists(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}

pub(super) fn state(theirs: &Path, here: &Path) -> ImportState {
    let Ok(theirs) = std::fs::read(theirs) else {
        return ImportState::Nothing;
    };
    match std::fs::read(here) {
        Ok(own) if own == theirs => ImportState::Nothing,
        Ok(own) if own.trim_ascii().is_empty() => ImportState::New,
        Ok(_) => ImportState::Different,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => ImportState::New,
        Err(_) => ImportState::Different,
    }
}

/// Whether a later Harness than this one made the backup.
fn newer(version: &str, current: &str) -> bool {
    let numbers = |version: &str| -> Vec<u64> {
        version
            .split(['.', '-', '+'])
            .take(3)
            .map(|part| part.parse().unwrap_or(0))
            .collect()
    };
    numbers(version) > numbers(current)
}

#[test]
fn versions_compare_by_number() {
    assert!(newer("0.10.0", "0.9.9"));
    assert!(!newer("0.999.0", "1.0.0"));
    assert!(!newer("1.0.0", "1.0.0"));
    assert!(!newer("nonsense", "0.1.0"));
}
