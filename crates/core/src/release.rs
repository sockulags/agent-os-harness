//! `harness release`: one version in every manifest, and checks on a published release.

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::update::{self, Manifest, WINDOWS_PLATFORM};

/// Files that carry the app version. The Tauri app takes its version from Cargo.
pub const VERSIONED_FILES: [&str; 2] = ["Cargo.toml", "apps/desktop/package.json"];

/// What changed in each version. The app shows it, and a release takes its notes from it.
const CHANGELOG: &str = "CHANGELOG.md";
const UNRELEASED: &str = "Unreleased";

pub fn installer_name(version: &str) -> String {
    format!("Harness_{version}_x64-setup.exe")
}

fn is_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
}

/// The line index and value of the version in `text`, for the given file kind.
fn find_version(file: &str, text: &str) -> Option<(usize, String)> {
    let mut in_workspace_package = false;
    for (index, line) in text.lines().enumerate() {
        let trimmed = line.trim();
        if file.ends_with(".toml") {
            if trimmed.starts_with('[') {
                in_workspace_package = trimmed == "[workspace.package]";
                continue;
            }
            if in_workspace_package && let Some(rest) = trimmed.strip_prefix("version") {
                let value = rest.trim().strip_prefix('=')?.trim().trim_matches('"');
                return Some((index, value.to_owned()));
            }
        } else if let Some(rest) = trimmed.strip_prefix("\"version\"") {
            let value = rest
                .trim()
                .strip_prefix(':')?
                .trim()
                .trim_end_matches(',')
                .trim_matches('"');
            return Some((index, value.to_owned()));
        }
    }
    None
}

fn read(root: &Path, file: &str) -> Result<(PathBuf, String), String> {
    let path = root.join(file);
    std::fs::read_to_string(&path)
        .map(|text| (path.clone(), text))
        .map_err(|error| format!("could not read {}: {error}", path.display()))
}

/// The heading's line and the text under `## <name>`, up to the next version.
fn section(changelog: &str, name: &str) -> Option<(usize, String)> {
    let titled = |line: &str| line.strip_prefix("## ").map(str::to_owned);
    let start = changelog.lines().position(|line| {
        titled(line).is_some_and(|title| title.split(" · ").next() == Some(name))
    })?;
    let text: Vec<&str> = changelog
        .lines()
        .skip(start + 1)
        .take_while(|line| titled(line).is_none())
        .collect();
    Some((start, text.join("\n").trim().to_owned()))
}

/// The release notes for one version; refuses a version without any.
pub fn notes(root: &Path, version: &str) -> Result<String, String> {
    let (_, text) = read(root, CHANGELOG)?;
    section(&text, version)
        .map(|(_, notes)| notes)
        .filter(|notes| !notes.is_empty())
        .ok_or_else(|| format!("{CHANGELOG} says nothing about {version}"))
}

/// The version every manifest agrees on; refuses a mismatch and a version without notes.
pub fn check(root: &Path) -> Result<String, String> {
    let version = agreed(root)?;
    notes(root, &version).map(|_| version)
}

fn agreed(root: &Path) -> Result<String, String> {
    let mut found: Vec<(String, String)> = Vec::new();
    for file in VERSIONED_FILES {
        let (_, text) = read(root, file)?;
        let (_, version) =
            find_version(file, &text).ok_or_else(|| format!("{file} has no version"))?;
        found.push((file.to_owned(), version));
    }
    let first = found[0].1.clone();
    if found.iter().all(|(_, version)| *version == first) {
        Ok(first)
    } else {
        Err(format!(
            "the versions differ: {}",
            found
                .iter()
                .map(|(file, version)| format!("{file} {version}"))
                .collect::<Vec<_>>()
                .join(", ")
        ))
    }
}

/// Sets `version` in every manifest and gives it the unreleased notes, dated `today`.
pub fn prepare(root: &Path, version: &str, today: &str) -> Result<(), String> {
    if !is_version(version) {
        return Err(format!("{version} is not a version like 1.2.3"));
    }
    // Before anything is written, so a release without notes leaves the manifests alone.
    if notes(root, version).is_err() {
        notes(root, UNRELEASED)?;
        let (path, text) = read(root, CHANGELOG)?;
        let dated = format!("## {UNRELEASED}\n\n## {version} · {today}");
        let updated = text.replacen(&format!("## {UNRELEASED}"), &dated, 1);
        std::fs::write(&path, updated)
            .map_err(|error| format!("could not write {}: {error}", path.display()))?;
    }
    for file in VERSIONED_FILES {
        let (path, text) = read(root, file)?;
        let (line, old) =
            find_version(file, &text).ok_or_else(|| format!("{file} has no version"))?;
        let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
        lines[line] = lines[line].replacen(&format!("\"{old}\""), &format!("\"{version}\""), 1);
        let mut updated = lines.join("\n");
        if text.ends_with('\n') {
            updated.push('\n');
        }
        std::fs::write(&path, updated)
            .map_err(|error| format!("could not write {}: {error}", path.display()))?;
    }
    check(root).map(|_| ())
}

/// What `harness release verify` downloaded for one version.
pub struct Published<'a> {
    /// The GitHub API's answer for the repository's latest release.
    pub latest_release: &'a Value,
    pub manifest: &'a [u8],
    pub installer: &'a [u8],
}

/// Checks a published release; returns one line per check that passed.
pub fn verify(
    version: &str,
    public_key: &str,
    published: &Published,
) -> Result<Vec<String>, String> {
    let mut passed = Vec::new();
    let release = published.latest_release;
    let tag = release["tag_name"].as_str().unwrap_or_default();
    if tag != format!("v{version}") {
        return Err(format!("the latest release is {tag}, not v{version}"));
    }
    if release["draft"].as_bool() != Some(false) || release["prerelease"].as_bool() != Some(false) {
        return Err(format!("v{version} is a draft or a prerelease"));
    }
    passed.push(format!("v{version} is the latest release"));

    let assets: Vec<&str> = release["assets"]
        .as_array()
        .map(|assets| {
            assets
                .iter()
                .filter_map(|asset| asset["name"].as_str())
                .collect()
        })
        .unwrap_or_default();
    let installer = installer_name(version);
    for expected in [
        installer.clone(),
        format!("{installer}.sig"),
        "latest.json".into(),
    ] {
        if !assets.contains(&expected.as_str()) {
            return Err(format!("the release has no {expected}"));
        }
    }
    passed.push("installer, signature and latest.json are attached".into());

    let manifest: Manifest = serde_json::from_slice(published.manifest)
        .map_err(|error| format!("latest.json is not an update manifest: {error}"))?;
    if manifest.version.trim_start_matches('v') != version {
        return Err(format!(
            "latest.json announces {}, not {version}",
            manifest.version
        ));
    }
    let platform = manifest
        .platforms
        .get(WINDOWS_PLATFORM)
        .ok_or_else(|| format!("latest.json has no {WINDOWS_PLATFORM} entry"))?;
    if !platform.url.ends_with(&format!("/v{version}/{installer}")) {
        return Err(format!(
            "latest.json points at {}, not this release's installer",
            platform.url
        ));
    }
    passed.push(format!(
        "latest.json announces {version} and points at its installer"
    ));

    update::verify(
        published.installer,
        &platform.signature,
        public_key,
        version,
    )?;
    passed.push("the installer's signature matches the key built into the app".into());
    Ok(passed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn repo(cargo: &str, package: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("Cargo.toml"), cargo).unwrap();
        std::fs::create_dir_all(dir.path().join("apps/desktop")).unwrap();
        std::fs::write(dir.path().join("apps/desktop/package.json"), package).unwrap();
        std::fs::write(dir.path().join(CHANGELOG), LOG).unwrap();
        dir
    }

    const LOG: &str = "# Changelog\n\n## Unreleased\n\n- New.\n\n## 0.0.1 · 2026-12-01\n\n- Old.\n";
    const CARGO: &str = "[workspace]\nmembers = []\n\n[workspace.package]\nversion = \"0.0.1\"\nedition = \"2024\"\n\n[workspace.lints.rust]\n";
    const PACKAGE: &str =
        "{\n  \"name\": \"harness-desktop\",\n  \"version\": \"0.0.1\",\n  \"private\": true\n}\n";

    #[test]
    fn prepare_sets_every_manifest_and_check_agrees() {
        let dir = repo(CARGO, PACKAGE);
        assert_eq!(check(dir.path()), Ok("0.0.1".into()));
        prepare(dir.path(), "0.2.0", "2026-12-24").unwrap();
        assert_eq!(check(dir.path()), Ok("0.2.0".into()));
        let cargo = std::fs::read_to_string(dir.path().join("Cargo.toml")).unwrap();
        assert!(cargo.contains("[workspace.package]\nversion = \"0.2.0\"\nedition"));
    }

    #[test]
    fn a_release_takes_the_unreleased_notes_and_needs_some() {
        let dir = repo(CARGO, PACKAGE);
        assert_eq!(notes(dir.path(), "0.0.1"), Ok("- Old.".into()));
        prepare(dir.path(), "0.2.0", "2026-12-24").unwrap();
        assert_eq!(notes(dir.path(), "0.2.0"), Ok("- New.".into()));
        let log = std::fs::read_to_string(dir.path().join(CHANGELOG)).unwrap();
        assert!(log.contains("## Unreleased\n\n## 0.2.0 · 2026-12-24\n\n- New."));

        // The unreleased section is empty now, so the next version has nothing to say.
        assert!(prepare(dir.path(), "0.3.0", "2026-12-25").is_err());
        assert_eq!(check(dir.path()), Ok("0.2.0".into()));
    }

    #[test]
    fn check_refuses_a_mismatch_and_prepare_refuses_a_bad_version() {
        let dir = repo(CARGO, &PACKAGE.replace("0.0.1", "0.0.2"));
        let error = check(dir.path()).unwrap_err();
        assert!(
            error.contains("Cargo.toml 0.0.1, apps/desktop/package.json 0.0.2"),
            "{error}"
        );
        assert!(prepare(dir.path(), "v1.2", "2026-12-24").is_err());
    }

    const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/update");

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(format!("{FIXTURES}/{name}")).unwrap()
    }

    fn published_parts(version: &str) -> (Value, Vec<u8>) {
        let installer = installer_name(version);
        let release = json!({
            "tag_name": format!("v{version}"),
            "draft": false,
            "prerelease": false,
            "assets": [{"name": installer}, {"name": format!("{installer}.sig")}, {"name": "latest.json"}],
        });
        let manifest = json!({
            "version": version,
            "platforms": {"windows-x86_64": {
                "signature": String::from_utf8(fixture("installer.bin.sig")).unwrap(),
                "url": format!("https://github.com/o/r/releases/download/v{version}/{installer}"),
            }},
        });
        (release, serde_json::to_vec(&manifest).unwrap())
    }

    #[test]
    fn verify_accepts_a_complete_signed_release() {
        let (release, manifest) = published_parts("0.2.0");
        let installer = fixture("installer.bin");
        let key = String::from_utf8(fixture("test-key.pub")).unwrap();
        let passed = verify(
            "0.2.0",
            &key,
            &Published {
                latest_release: &release,
                manifest: &manifest,
                installer: &installer,
            },
        )
        .unwrap();
        assert_eq!(passed.len(), 4);
    }

    #[test]
    fn verify_refuses_a_tampered_installer_and_a_release_that_is_not_latest() {
        let (release, manifest) = published_parts("0.2.0");
        let mut installer = fixture("installer.bin");
        installer[3] ^= 0x20;
        let key = String::from_utf8(fixture("test-key.pub")).unwrap();
        let published = Published {
            latest_release: &release,
            manifest: &manifest,
            installer: &installer,
        };
        assert!(
            verify("0.2.0", &key, &published)
                .unwrap_err()
                .contains("does not match")
        );
        assert!(
            verify("0.3.0", &key, &published)
                .unwrap_err()
                .contains("not v0.3.0")
        );
    }
}
