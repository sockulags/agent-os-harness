//! A project's files: its own folder, which every thread can use, and what the threads showed.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use harness_contracts::{LedgerEntry, MediaFile, ProjectFile, ThreadEvent};

use crate::clock::format_utc;
use crate::media;

/// The page shows the newest of these.
const MOST: usize = 500;
/// A prompt names this many, and the overview an agent asks for this many.
const IN_PROMPT: usize = 30;
const IN_OVERVIEW: usize = 60;
const DEEPEST: usize = 6;
/// Files a reply may name that are results in themselves, unlike source code.
const RESULTS: [&str; 8] = ["md", "pdf", "docx", "xlsx", "pptx", "csv", "html", "zip"];

/// The project's own folder. Made when it is first needed.
pub fn folder(home: &Path, project: &str) -> PathBuf {
    home.join("project-files").join(project)
}

pub fn make(home: &Path, project: &str) -> Result<PathBuf, String> {
    let folder = folder(home, project);
    std::fs::create_dir_all(&folder)
        .map_err(|error| format!("Could not make {}: {error}", folder.display()))?;
    Ok(folder)
}

fn changed(path: &Path) -> Option<String> {
    let since = path
        .metadata()
        .ok()?
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    Some(format_utc(since.as_secs(), since.subsec_millis()))
}

/// Every plain file below `folder`. Hidden ones and links are left out.
fn walk(folder: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let hidden = entry.file_name().to_string_lossy().starts_with('.');
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if hidden || kind.is_symlink() {
            continue;
        }
        if kind.is_dir() && depth < DEEPEST {
            walk(&entry.path(), depth + 1, found);
        } else if kind.is_file() {
            found.push(entry.path());
        }
    }
}

fn is_result(file: &MediaFile) -> bool {
    file.kind != harness_contracts::MediaKind::File
        || Path::new(&file.path)
            .extension()
            .and_then(|ending| ending.to_str())
            .is_some_and(|ending| RESULTS.contains(&ending.to_ascii_lowercase().as_str()))
}

/// What one thread was given and what it showed, with when.
fn shown(entries: &[LedgerEntry]) -> Vec<(String, MediaFile)> {
    let mut all = Vec::new();
    for entry in entries {
        let files: Vec<MediaFile> = match &entry.event {
            ThreadEvent::UserMessage { attachments, .. } => attachments.clone(),
            ThreadEvent::Media { groups } => groups
                .iter()
                .flat_map(|group| &group.files)
                .filter(|file| is_result(file))
                .cloned()
                .collect(),
            _ => continue,
        };
        all.extend(files.into_iter().map(|file| (entry.at.clone(), file)));
    }
    all
}

/// The project's files, newest first. A file that is gone is left out, and one that several
/// threads showed is listed once.
pub fn list(
    home: &Path,
    project: &str,
    threads: &[(String, Vec<LedgerEntry>)],
    hidden: &BTreeMap<String, String>,
) -> Vec<ProjectFile> {
    let mut known: HashMap<PathBuf, ProjectFile> = HashMap::new();
    for (id, entries) in threads {
        for (at, file) in shown(entries) {
            if hidden.get(&file.path).is_some_and(|since| *since >= at) {
                continue;
            }
            let path = PathBuf::from(&file.path);
            if known.get(&path).is_some_and(|old| old.at >= at) || !path.is_file() {
                continue;
            }
            let thread = Some(id.clone());
            known.insert(path, ProjectFile { file, at, thread });
        }
    }
    let mut own = Vec::new();
    walk(&folder(home, project), 0, &mut own);
    for path in own {
        let (Some(at), Some(file)) = (changed(&path), media::file(path.clone())) else {
            continue;
        };
        // The folder knows when the file changed last. A thread only when it showed it.
        let thread = known.remove(&path).and_then(|shown| shown.thread);
        known.insert(path, ProjectFile { file, at, thread });
    }
    let mut all: Vec<_> = known.into_values().collect();
    all.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.file.path.cmp(&b.file.path)));
    all.truncate(MOST);
    all
}

fn lines(names: Vec<String>, left: usize) -> String {
    let mut text: String = names
        .iter()
        .map(|name| format!("\n- {}", name.replace(char::is_control, " ")))
        .collect();
    if left > 0 {
        text.push_str(&format!("\n- and {left} older"));
    }
    text
}

/// The newest files in the project's own folder, by name. Without times, so that a prompt only
/// changes when a file comes or goes.
pub(super) fn for_prompt(home: &Path, project: &str) -> String {
    let folder = folder(home, project);
    let mut found = Vec::new();
    walk(&folder, 0, &mut found);
    found.sort_by_cached_key(|path| std::cmp::Reverse(changed(path)));
    let left = found.len().saturating_sub(IN_PROMPT);
    found.truncate(IN_PROMPT);
    let mut names: Vec<_> = found
        .iter()
        .filter_map(|path| path.strip_prefix(&folder).ok())
        .map(|path| path.display().to_string())
        .collect();
    names.sort();
    lines(names, left)
}

/// The same files the user sees, with where each is, also those in a thread's own folder.
pub(super) fn for_overview(files: &[ProjectFile]) -> String {
    let named = files.iter().take(IN_OVERVIEW).map(|known| {
        let from = known.thread.as_ref();
        let from = from.map_or(String::new(), |id| format!(" (thread {id})"));
        format!("{}{from}", known.file.path)
    });
    lines(named.collect(), files.len().saturating_sub(IN_OVERVIEW))
}

/// Deletes a file in the project's own folder. One from elsewhere, such as a repository, stays on
/// disk, and the answer is false.
pub fn delete(home: &Path, project: &str, path: &Path) -> Result<bool, String> {
    let (Ok(folder), Ok(real)) = (folder(home, project).canonicalize(), path.canonicalize()) else {
        return Ok(false);
    };
    if !real.starts_with(&folder) || !real.is_file() {
        return Ok(false);
    }
    std::fs::remove_file(&real)
        .map(|()| true)
        .map_err(|error| format!("Could not delete {}: {error}", path.display()))
}

/// Copies files the user attached into the project's folder. An older file with the same name
/// stays, and the new one gets a number.
pub fn add(home: &Path, project: &str, files: &[MediaFile]) -> Result<(), String> {
    if !files.iter().all(|file| media::is_saved(home, file)) {
        return Err("Attach the file again.".into());
    }
    let folder = make(home, project)?;
    for file in files {
        let from = Path::new(&file.path);
        let stem = from.file_stem().unwrap_or_default().to_string_lossy();
        let ending = from
            .extension()
            .map(|ending| format!(".{}", ending.to_string_lossy()))
            .unwrap_or_default();
        let mut source = std::fs::File::open(from).map_err(|error| error.to_string())?;
        let mut number = 1;
        loop {
            let name = if number == 1 {
                format!("{stem}{ending}")
            } else {
                format!("{stem} {number}{ending}")
            };
            match std::fs::File::create_new(folder.join(&name)) {
                Ok(mut target) => {
                    std::io::copy(&mut source, &mut target)
                        .map_err(|error| format!("Could not save {name}: {error}"))?;
                    break;
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => number += 1,
                Err(error) => return Err(format!("Could not save {name}: {error}")),
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(at: &str, event: ThreadEvent) -> LedgerEntry {
        LedgerEntry {
            seq: 1,
            at: at.into(),
            worker: None,
            event,
        }
    }

    #[test]
    fn files_from_the_folder_and_from_threads_show_once_and_newest_first() {
        let home = tempfile::tempdir().unwrap();
        let code = tempfile::tempdir().unwrap();
        let write = |name: &str| {
            let path = code.path().join(name);
            std::fs::write(&path, "x").unwrap();
            path
        };
        let (picture, source, report) = (write("shot.png"), write("main.rs"), write("report.pdf"));
        let saved = media::save(home.path(), "plan.txt", b"plan", 1).unwrap();
        add(home.path(), "p1", &[saved.clone(), saved.clone()]).unwrap();
        std::fs::write(folder(home.path(), "p1").join(".hidden"), "x").unwrap();
        let named = |paths: &[&PathBuf]| ThreadEvent::Media {
            groups: vec![harness_contracts::MediaGroup {
                folder: None,
                total: 1,
                files: paths
                    .iter()
                    .filter_map(|path| media::file(path.to_path_buf()))
                    .collect(),
            }],
        };
        let gone = MediaFile {
            path: code.path().join("gone.png").display().to_string(),
            ..saved
        };
        let given = ThreadEvent::UserMessage {
            text: String::new(),
            attachments: vec![gone],
        };
        let entries = vec![
            entry("2020-01-01T10:00:00.000Z", named(&[&picture, &source])),
            entry("2020-01-02T10:00:00.000Z", named(&[&report])),
            entry("2020-01-03T10:00:00.000Z", named(&[&picture])),
            entry("2020-01-04T10:00:00.000Z", given),
        ];
        let threads = [("t1".into(), entries)];
        let hidden = |at: &str| BTreeMap::from([(picture.display().to_string(), at.to_owned())]);
        let count = |hidden| list(home.path(), "p1", &threads, &hidden).len();
        assert_eq!(count(hidden("2020-01-05T10:00:00.000Z")), 3);
        // The thread showed it again after that.
        assert_eq!(count(hidden("2020-01-02T10:00:00.000Z")), 4);
        let all = list(home.path(), "p1", &threads, &BTreeMap::new());
        let names: Vec<_> = all
            .iter()
            .map(|found| {
                Path::new(&found.file.path)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
            })
            .collect();
        let mut own = names[..2].to_vec();
        own.sort();
        assert_eq!(own, ["plan 2.txt", "plan.txt"]);
        assert_eq!(names[2..], ["shot.png", "report.pdf"]);
        assert_eq!(
            (&all[0].thread, &all[2].thread),
            (&None, &Some("t1".into()))
        );
        assert_eq!(all[2].at, "2020-01-03T10:00:00.000Z");
        assert_eq!(Path::new(&all[2].file.path), picture);
        // Only what lies in the project's own folder is deleted.
        assert_eq!(delete(home.path(), "p1", &picture), Ok(false));
        assert!(picture.is_file());
        let own = PathBuf::from(&all[0].file.path);
        assert_eq!(delete(home.path(), "p1", &own), Ok(true));
        assert!(!own.exists());
        let around = folder(home.path(), "p1").join("../../media");
        std::fs::create_dir_all(&around).unwrap();
        std::fs::write(around.join("keep.txt"), "x").unwrap();
        assert_eq!(
            delete(home.path(), "p1", &around.join("keep.txt")),
            Ok(false)
        );
    }

    #[test]
    fn only_a_file_the_user_attached_is_copied() {
        let home = tempfile::tempdir().unwrap();
        let secret = home.path().join("remote.json");
        std::fs::write(&secret, "x").unwrap();
        let file = media::file(secret).unwrap();
        assert!(add(home.path(), "p1", &[file]).is_err());
        assert!(!folder(home.path(), "p1").exists());
    }
}
