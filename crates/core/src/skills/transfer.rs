//! Skills in a backup: what to pack, and how another computer's skills join this one's.
use super::*;
use harness_contracts::ImportNames;

fn local_id(root: &Path) -> String {
    format!(
        "local:{}",
        crate::run_gate::fnv(&[root.to_string_lossy().to_string()])
    )
}

fn builtin(name: &str) -> Option<&'static str> {
    BUILT_IN
        .iter()
        .find(|(known, _)| *known == name)
        .map(|(_, markdown)| *markdown)
}

/// The parts of a version's folder. None unless it lies inside the package cache.
fn package_parts(directory: &str) -> Option<Vec<&str>> {
    let parts: Vec<&str> = directory.split(['/', '\\']).collect();
    (parts[0].starts_with("package-") && parts.iter().all(|part| crate::backup::portable(part)))
        .then_some(parts)
}

/// The downloaded packages the library still uses.
pub(crate) fn packages(library: &[u8]) -> Result<BTreeSet<String>, String> {
    let library: Library = serde_json::from_slice(library).map_err(|e| e.to_string())?;
    Ok(library
        .versions
        .values()
        .flatten()
        .filter_map(|version| package_parts(version.directory.as_deref()?))
        .map(|parts| parts[0].to_owned())
        .collect())
}

/// The skill folders that are switched off. Their ids hold the full path, so a backup names them.
pub(crate) fn folders_off(home: &Path) -> Vec<String> {
    let disabled = Library::load(home).unwrap_or_default().disabled;
    children(home)
        .into_iter()
        .filter(|(_, root)| disabled.contains(&local_id(root)))
        .map(|(name, _)| name)
        .collect()
}

fn children(home: &Path) -> Vec<(String, PathBuf)> {
    crate::backup::children(&home.join("skills"))
        .into_iter()
        .filter(|(_, root)| root.is_dir() && !root.is_symlink())
        .collect()
}

/// Skills waiting in an import's staging folder.
pub(crate) struct Incoming {
    library: Library,
    folders: Vec<(String, PathBuf)>,
    off: Vec<String>,
    /// Where a replaced folder waits until its copy is no longer needed.
    aside: PathBuf,
}

pub(crate) fn read(stage: &Path, off: Vec<String>) -> Result<Incoming, String> {
    let mut library = Library::load(stage)?;
    if !library
        .versions
        .keys()
        .chain(library.drafts.keys())
        .all(|name| valid(name))
    {
        return Err("a skill has a name Harness does not use".into());
    }
    for version in library.versions.values_mut().flatten() {
        if let Some(directory) = &mut version.directory {
            let parts =
                package_parts(directory).ok_or("a skill names a folder outside its package")?;
            *directory = parts.join("/");
        }
    }
    Ok(Incoming {
        library,
        folders: children(stage),
        off,
        aside: stage.join("replaced"),
    })
}

/// Every file below a folder with its bytes.
fn tree(root: &Path) -> Option<BTreeMap<PathBuf, Vec<u8>>> {
    fn walk(root: &Path, folder: &Path, files: &mut BTreeMap<PathBuf, Vec<u8>>) -> Option<()> {
        for (_, path) in crate::backup::children(folder) {
            if path.is_symlink() {
                return None;
            }
            if path.is_dir() {
                walk(root, &path, files)?;
            } else {
                files.insert(
                    path.strip_prefix(root).ok()?.into(),
                    std::fs::read(&path).ok()?,
                );
            }
        }
        Some(())
    }
    let mut files = BTreeMap::new();
    walk(root, root, &mut files)?;
    Some(files)
}

#[derive(PartialEq)]
enum Found {
    New,
    Same,
    Different,
}

fn compare_library(here: &Library, name: &str, theirs: &[Version]) -> Found {
    let Some(theirs) = theirs.last() else {
        return Found::Same;
    };
    match (
        here.versions.get(name).and_then(|own| own.last()),
        builtin(name),
    ) {
        (Some(own), _) if own.markdown == theirs.markdown => Found::Same,
        (None, Some(own)) if own == theirs.markdown => Found::Same,
        (None, None) => Found::New,
        _ => Found::Different,
    }
}

fn compare_folder(here: &Path, theirs: &Path) -> Found {
    if here.symlink_metadata().is_err() {
        Found::New
    } else if tree(here).is_some_and(|own| tree(theirs) == Some(own)) {
        Found::Same
    } else {
        Found::Different
    }
}

impl Incoming {
    pub(crate) fn compare(&self, home: &Path) -> Result<ImportNames, String> {
        let here = Library::load(home)?;
        let mut names = ImportNames::default();
        let library = self
            .library
            .versions
            .iter()
            .map(|(name, versions)| (name, compare_library(&here, name, versions)));
        let folders = self
            .folders
            .iter()
            .map(|(name, root)| (name, compare_folder(&home.join("skills").join(name), root)));
        for (name, found) in library.chain(folders) {
            match found {
                Found::New => names.new.push(name.clone()),
                Found::Different => names.different.push(name.clone()),
                Found::Same => {}
            }
        }
        for list in [&mut names.new, &mut names.different] {
            list.sort();
            list.dedup();
        }
        Ok(names)
    }

    /// Adds the skills that are missing here and, with `replace`, takes the backup's version of
    /// those that differ. `keep` sets a file or folder of this computer aside first.
    pub(crate) fn apply(
        &self,
        home: &Path,
        replace: bool,
        keep: &mut dyn FnMut(&Path) -> Result<(), String>,
    ) -> Result<(), String> {
        let _guard = WRITE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut library = Library::load(home)?;
        let had_library = home.join("skill-library.json").exists();
        let before = serde_json::to_value(&library).map_err(|e| e.to_string())?;
        let mut switched = Vec::new();
        for (name, theirs) in &self.library.versions {
            match compare_library(&library, name, theirs) {
                Found::New => {
                    library.versions.insert(name.clone(), theirs.clone());
                }
                // Another version, so this computer's can be restored on the Skills page.
                Found::Different if replace => {
                    let id = format!("global:{name}");
                    let off = library.disabled.contains(&id);
                    library.save(theirs.last().ok_or("a skill has no version")?.clone())?;
                    if off {
                        library.disabled.insert(id);
                    }
                }
                _ => continue,
            }
            switched.push(name.as_str());
        }
        if !had_library {
            switched.extend(BUILT_IN.iter().map(|(name, _)| *name));
        }
        for name in switched {
            let id = format!("global:{name}");
            if self.library.disabled.contains(&id) {
                library.disabled.insert(id);
            }
        }
        for (name, draft) in &self.library.drafts {
            library
                .drafts
                .entry(name.clone())
                .or_insert_with(|| draft.clone());
        }
        let folder = home.join("skills");
        let mut moves = Vec::new();
        for (name, theirs) in &self.folders {
            let here = folder.join(name);
            let found = compare_folder(&here, theirs);
            if found == Found::New || (found == Found::Different && replace) {
                if self.off.contains(name) {
                    library.disabled.insert(local_id(&here));
                }
                moves.push((here, theirs, name, found));
            }
        }
        // What is switched off is written before its skill arrives.
        if serde_json::to_value(&library).map_err(|e| e.to_string())? != before {
            if had_library {
                keep(&home.join("skill-library.json"))?;
            }
            library.store(home)?;
        }
        for (here, theirs, name, found) in moves {
            std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
            if found == Found::Different {
                keep(&here)?;
                let aside = self.aside.join(name);
                std::fs::create_dir_all(&self.aside).map_err(|e| e.to_string())?;
                std::fs::rename(&here, &aside).map_err(|e| e.to_string())?;
                if let Err(error) = std::fs::rename(theirs, &here) {
                    let _ = std::fs::rename(&aside, &here);
                    return Err(error.to_string());
                }
            } else {
                std::fs::rename(theirs, &here).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
}
