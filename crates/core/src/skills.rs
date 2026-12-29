//! Portable skill catalog. Reading metadata never installs software, fetches Git or runs a hook.
use harness_contracts::{SkillChange, SkillInfo, SkillRepo};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

mod github;
#[cfg(test)]
mod tests;
pub(crate) mod tools;
pub(crate) mod transfer;
const PRESENT: &str = include_str!("skills/present/SKILL.md");
const BUILT_IN: [(&str, &str); 3] = [
    ("present", PRESENT),
    ("proof", include_str!("skills/proof/SKILL.md")),
    ("slides", include_str!("skills/slides/SKILL.md")),
];
/// Files beside a built-in skill's instructions, read only when they are needed.
const RESOURCES: [(&str, &str, &str); 4] = [
    (
        "slides",
        "charts.md",
        include_str!("skills/slides/charts.md"),
    ),
    (
        "slides",
        "styles/signal.html",
        include_str!("skills/slides/styles/signal.html"),
    ),
    (
        "slides",
        "styles/harbor.html",
        include_str!("skills/slides/styles/harbor.html"),
    ),
    (
        "slides",
        "styles/almanac.html",
        include_str!("skills/slides/styles/almanac.html"),
    ),
];
const LIMIT: usize = 64 * 1024;
static WRITE: Mutex<()> = Mutex::new(());

#[derive(Default, Serialize, Deserialize)]
struct Library {
    versions: BTreeMap<String, Vec<Version>>,
    drafts: BTreeMap<String, String>,
    disabled: BTreeSet<String>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Version {
    markdown: String,
    github: Option<SkillRepo>,
    // Relative to the local package cache. Older revisions retain their own resources.
    directory: Option<String>,
}

#[derive(Clone)]
pub struct Catalog {
    home: PathBuf,
    project: Option<PathBuf>,
    provider: String,
}

pub(super) fn valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        && name != "save-skill"
}

fn parse(markdown: &str) -> Result<(String, String), String> {
    if markdown.len() > LIMIT || markdown.contains('\0') {
        return Err("Use a UTF-8 skill of at most 64 KiB.".into());
    }
    let mut lines = markdown.trim_start_matches('\u{feff}').lines();
    if lines.next() != Some("---") {
        return Err("Start SKILL.md with --- and a name and description.".into());
    }
    let mut name = String::new();
    let mut desc = String::new();
    let mut multiline = false;
    loop {
        let line = lines.next().ok_or("Close the skill header with ---.")?;
        if line.trim_end() == "---" {
            break;
        }
        if multiline && line.starts_with(char::is_whitespace) {
            desc.push(' ');
            desc.push_str(line.trim());
            continue;
        }
        multiline = false;
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim().trim_matches(['"', '\'']);
        match key {
            "name" => name = value.into(),
            "description" if matches!(value, ">" | "|" | ">-" | "|-") => multiline = true,
            "description" => desc = value.into(),
            _ => {}
        }
    }
    if !valid(&name) {
        return Err(
            "Use 1–64 letters, digits, hyphens or underscores. The name save-skill is reserved."
                .into(),
        );
    }
    if desc.trim().is_empty() || !lines.any(|l| !l.trim().is_empty()) {
        return Err("Include a description and instructions below the header.".into());
    }
    Ok((
        name,
        desc.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(360)
            .collect(),
    ))
}

fn read_file(root: &Path, file: &str) -> Result<String, String> {
    if file.is_empty()
        || file.contains([':', '\\'])
        || file
            .split('/')
            .any(|p| matches!(p, "" | "." | ".." | ".git"))
    {
        return Err("Use a relative file inside this skill.".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let path = root.join(file).canonicalize().map_err(|e| e.to_string())?;
    if !path.starts_with(&root)
        || !path
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= LIMIT as u64)
    {
        return Err("Choose a text file inside the skill up to 64 KiB.".into());
    }
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}

struct Entry {
    info: SkillInfo,
    markdown: String,
    root: Option<PathBuf>,
}

impl Library {
    fn load(home: &Path) -> Result<Self, String> {
        match std::fs::read(home.join("skill-library.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e.to_string()),
        }
    }
    fn store(&self, home: &Path) -> Result<(), String> {
        std::fs::create_dir_all(home).map_err(|e| e.to_string())?;
        let temp = tempfile::NamedTempFile::new_in(home).map_err(|e| e.to_string())?;
        serde_json::to_writer(temp.as_file(), self).map_err(|e| e.to_string())?;
        temp.persist(home.join("skill-library.json"))
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    fn save(&mut self, version: Version) -> Result<(), String> {
        let (name, _) = parse(&version.markdown)?;
        let versions = self.versions.entry(name.clone()).or_default();
        if versions.is_empty()
            && let Some((_, original)) = BUILT_IN.iter().find(|(built_in, _)| *built_in == name)
        {
            versions.push(Version {
                markdown: (*original).into(),
                github: None,
                directory: None,
            })
        }
        versions.push(version);
        Ok(())
    }
}

impl Catalog {
    pub fn new(home: &Path, project: Option<&Path>, provider: &str) -> Self {
        Self {
            home: home.to_owned(),
            project: project.map(Path::to_owned),
            provider: provider.into(),
        }
    }
    fn folders(&self) -> Vec<(String, PathBuf)> {
        let mut dirs = vec![("Local".into(), self.home.join("skills"))];
        if let Some(project) = &self.project {
            dirs.push(("Project".into(), project.join(".harness/skills")));
            dirs.push(("Agents".into(), project.join(".agents/skills")));
        }
        if let Some(user) = std::env::home_dir() {
            let provider = match self.provider.as_str() {
                "codex" => Some(("Codex", ".codex")),
                "claude" => Some(("Claude", ".claude")),
                "gemini" => Some(("Gemini", ".gemini")),
                _ => None,
            };
            if let Some((source, folder)) = provider {
                if let Some(project) = &self.project {
                    dirs.push((
                        format!("{source} project"),
                        project.join(folder).join("skills"),
                    ));
                }
                dirs.push((source.into(), user.join(folder).join("skills")));
                dirs.push(("Personal".into(), user.join(".agents/skills")));
            }
        }
        dirs
    }

    fn entries(&self) -> Result<Vec<Entry>, String> {
        let lib = Library::load(&self.home)?;
        let mut entries = Vec::new();
        let mut add = |id: String,
                       source: &str,
                       markdown: String,
                       root: Option<PathBuf>,
                       versions: u32,
                       github: Option<SkillRepo>,
                       draft: bool| {
            let Ok((name, description)) = parse(&markdown) else {
                return;
            };
            let enabled = !draft && !lib.disabled.contains(&id);
            entries.push(Entry {
                info: SkillInfo {
                    id,
                    name,
                    description,
                    source: source.into(),
                    enabled,
                    versions,
                    github,
                    draft,
                },
                markdown,
                root,
            });
        };
        for (name, text) in BUILT_IN {
            if lib.versions.contains_key(name) {
                continue;
            }
            add(
                format!("global:{name}"),
                "Built-in",
                text.into(),
                None,
                1,
                None,
                false,
            );
        }
        for (name, versions) in &lib.versions {
            if let Some(last) = versions.last() {
                let source = if last.github.is_some() {
                    "GitHub"
                } else {
                    "Harness"
                };
                add(
                    format!("global:{name}"),
                    source,
                    last.markdown.clone(),
                    last.directory
                        .as_ref()
                        .map(|d| self.home.join("packages").join(d)),
                    versions.len() as u32,
                    last.github.clone(),
                    false,
                );
            }
        }
        for (name, text) in &lib.drafts {
            add(
                format!("draft:{name}"),
                "Draft",
                text.clone(),
                None,
                0,
                None,
                true,
            )
        }
        for (source, dir) in self.folders() {
            if self.project.as_ref().is_some_and(|p| {
                dir.starts_with(p)
                    && !crate::run_gate::real(&dir).starts_with(crate::run_gate::real(p))
            }) {
                continue;
            }
            let Ok(files) = dir.read_dir() else { continue };
            for file in files.flatten().take(512) {
                let root = file.path();
                if root.is_symlink() || !root.is_dir() {
                    continue;
                }
                if let Ok(text) = read_file(&root, "SKILL.md") {
                    add(
                        format!(
                            "{}:{}",
                            source.to_lowercase().replace(' ', "-"),
                            crate::run_gate::fnv(&[root.to_string_lossy().to_string()])
                        ),
                        &source,
                        text,
                        Some(root),
                        0,
                        None,
                        false,
                    );
                }
            }
        }
        entries.sort_by(|a, b| {
            a.info
                .name
                .cmp(&b.info.name)
                .then(a.info.id.cmp(&b.info.id))
        });
        Ok(entries)
    }

    pub fn list(&self) -> Result<Vec<SkillInfo>, String> {
        Ok(self.entries()?.into_iter().map(|e| e.info).collect())
    }

    fn find(&self, key: &str, active: bool) -> Result<Entry, String> {
        let mut matches = self
            .entries()?
            .into_iter()
            .filter(|e| (!active || e.info.enabled) && (e.info.name == key || e.info.id == key));
        let found = matches
            .next()
            .ok_or("Skill unavailable. Check the current skill list.")?;
        if matches.next().is_some() {
            return Err("More than one skill has that name. Use the exact skill id.".into());
        }
        Ok(found)
    }

    fn resource(&self, skill: &str, file: &str) -> Result<String, String> {
        if (skill, file) == ("slides", "style") {
            return crate::slide_style::for_agent(&self.home, self.project.as_deref());
        }
        RESOURCES
            .iter()
            .find(|(name, path, _)| *name == skill && *path == file)
            .map(|(_, _, text)| (*text).to_owned())
            .ok_or("This skill has no such file.".into())
    }

    pub fn inspect(&self, id: &str, version: Option<u32>) -> Result<String, String> {
        let entry = self.find(id, false)?;
        if let Some(v) = version
            && v != entry.info.versions
        {
            return Library::load(&self.home)?
                .versions
                .get(&entry.info.name)
                .and_then(|versions| versions.get(v.checked_sub(1)? as usize))
                .map(|x| x.markdown.clone())
                .ok_or("Version unavailable.".into());
        }
        Ok(entry.markdown)
    }

    pub fn change(&self, action: SkillChange) -> Result<(), String> {
        let publishing = matches!(action, SkillChange::Publish { .. });
        if let SkillChange::Install {
            repository,
            branch,
            folder,
        } = action
        {
            let (checkout, incoming) = github::download(&self.home, &repository, &branch, &folder)?;
            let mut changed = false;
            self.update(|lib| {
                for version in incoming {
                    let (name, _) = parse(&version.markdown)?;
                    if BUILT_IN.iter().any(|(built_in, _)| *built_in == name)
                        || lib
                            .versions
                            .get(&name)
                            .and_then(|v| v.last())
                            .is_some_and(|previous| {
                                previous.github.as_ref().is_none_or(|old| {
                                    old.repository != repository || old.folder != folder
                                })
                            })
                    {
                        return Err(format!("A different global skill already uses {name}."));
                    }
                    if lib
                        .versions
                        .get(&name)
                        .and_then(|v| v.last())
                        .is_some_and(|last| {
                            last.github
                                .as_ref()
                                .zip(version.github.as_ref())
                                .is_some_and(|(a, b)| a.commit == b.commit && a.branch == b.branch)
                        })
                    {
                        continue;
                    }
                    lib.save(version)?;
                    changed = true;
                }
                Ok(())
            })?;
            if changed {
                let _ = checkout.keep();
            }
            return Ok(());
        }
        self.update(|lib| {
            match action {
                SkillChange::Enable { id, enabled } => {
                    if enabled {
                        lib.disabled.remove(&id);
                    } else {
                        lib.disabled.insert(id);
                    }
                }
                SkillChange::Restore { name, version } => {
                    let old = lib
                        .versions
                        .get(&name)
                        .and_then(|v| v.get(version.checked_sub(1)? as usize))
                        .ok_or("Version unavailable.")?
                        .clone();
                    lib.save(old)?;
                    lib.disabled.remove(&format!("global:{name}"));
                }
                SkillChange::Save { name, markdown } | SkillChange::Publish { name, markdown } => {
                    if name != parse(&markdown)?.0 {
                        return Err("The name in SKILL.md must match.".into());
                    }
                    if publishing && lib.drafts.get(&name) != Some(&markdown) {
                        return Err("The proposal changed. Reopen it before activating.".into());
                    }
                    lib.save(Version {
                        markdown,
                        github: None,
                        directory: None,
                    })?;
                    lib.disabled.remove(&format!("global:{name}"));
                    lib.drafts.remove(&name);
                }
                SkillChange::Discard { name } => {
                    lib.drafts.remove(&name);
                }
                SkillChange::Install { .. } => unreachable!(),
            }
            Ok(())
        })
    }

    fn update(&self, edit: impl FnOnce(&mut Library) -> Result<(), String>) -> Result<(), String> {
        let _guard = WRITE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut lib = Library::load(&self.home)?;
        edit(&mut lib)?;
        lib.store(&self.home)
    }
}
