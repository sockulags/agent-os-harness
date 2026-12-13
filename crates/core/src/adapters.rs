//! Spec 72: the npm adapters (claude-agent-acp, codex-acp) are installed once under
//! `~/.harness/adapters` and started with Node directly. `npx` resolves the package on every
//! start, which costs seconds per agent on Windows and needs the network.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::Command;

use harness_contracts::ProviderDefinition;
use serde_json::Value;

/// The package and exact version an `npx -y <package>@<version>` provider runs, if it is one.
pub fn npm_package(provider: &ProviderDefinition) -> Option<(String, String)> {
    let command = Path::new(&provider.command)
        .file_stem()
        .and_then(|stem| stem.to_str())?;
    if command != "npx" {
        return None;
    }
    let spec = provider.args.iter().find(|arg| !arg.starts_with('-'))?;
    let at = spec.rfind('@').filter(|at| *at > 0)?;
    let (package, version) = (&spec[..at], &spec[at + 1..]);
    let mut parts = version.split('.');
    let exact = (0..3).all(|_| {
        parts.next().is_some_and(|part| {
            !part.is_empty()
                && (part == "0" || !part.starts_with('0'))
                && part.bytes().all(|c| c.is_ascii_digit())
        })
    }) && parts.next().is_none();
    exact.then(|| (package.to_owned(), version.to_owned()))
}

/// The folder one adapter version lives in.
pub fn folder(home: &Path, package: &str, version: &str) -> PathBuf {
    let name = package.trim_start_matches('@').replace('/', "-");
    home.join("adapters").join(format!("{name}-{version}"))
}

/// The script the installed package runs as its command, if it is installed.
pub fn entry(home: &Path, package: &str, version: &str) -> Option<PathBuf> {
    // `@scope/name` is two folders; joined as one path it keeps its `/` on Windows.
    let root = package.split('/').fold(
        folder(home, package, version).join("node_modules"),
        |path, part| path.join(part),
    );
    let manifest: Value =
        serde_json::from_str(&std::fs::read_to_string(root.join("package.json")).ok()?).ok()?;
    if manifest["version"].as_str() != Some(version) {
        return None;
    }
    let bin = match &manifest["bin"] {
        Value::String(path) => path.clone(),
        Value::Object(map) => map.values().find_map(Value::as_str)?.to_owned(),
        _ => return None,
    };
    let script = bin
        .split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .fold(root, |path, part| path.join(part));
    script.is_file().then_some(script)
}

/// Providers with every installed npm adapter started by Node directly. The others are as given.
pub fn resolve(home: &Path, providers: &[ProviderDefinition]) -> Vec<ProviderDefinition> {
    providers
        .iter()
        .map(|provider| {
            let Some((package, version)) = npm_package(provider) else {
                return provider.clone();
            };
            let Some(script) = entry(home, &package, &version) else {
                return provider.clone();
            };
            let spec = format!("{package}@{version}");
            let rest = provider
                .args
                .iter()
                .skip_while(|arg| **arg != spec)
                .skip(1)
                .cloned();
            ProviderDefinition {
                command: "node".into(),
                args: std::iter::once(script.display().to_string())
                    .chain(rest)
                    .collect(),
                ..provider.clone()
            }
        })
        .collect()
}

fn npm() -> &'static str {
    // Rust only resolves `.exe` files on Windows, and npm ships as a `.cmd` there.
    if cfg!(windows) { "npm.cmd" } else { "npm" }
}

/// Installs one adapter version. It goes to a scratch folder first, so a failed or interrupted
/// install never looks installed.
pub fn install(home: &Path, package: &str, version: &str) -> Result<PathBuf, String> {
    let target = folder(home, package, version);
    let scratch = target.with_extension("installing");
    let _ = std::fs::remove_dir_all(&scratch);
    std::fs::create_dir_all(&scratch)
        .map_err(|error| format!("could not make {}: {error}", scratch.display()))?;
    let output = harness_acp::no_window(&mut Command::new(npm()))
        .args([
            "install",
            "--no-audit",
            "--no-fund",
            "--loglevel=error",
            "--prefix",
        ])
        .arg(&scratch)
        .arg(format!("{package}@{version}"))
        .output()
        .map_err(|error| format!("could not run npm: {error}"))?;
    if !output.status.success() {
        let _ = std::fs::remove_dir_all(&scratch);
        return Err(format!(
            "npm install {package}@{version} failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let _ = std::fs::remove_dir_all(&target);
    std::fs::rename(&scratch, &target)
        .map_err(|error| format!("could not move {}: {error}", scratch.display()))?;
    entry(home, package, version)
        .ok_or_else(|| format!("{package}@{version} installed without a command to run"))
}

/// Installs the npm adapters that are not installed yet. Run it off the UI thread: npm takes a
/// while. A provider whose install fails keeps starting through npx.
pub fn install_missing(
    home: &Path,
    providers: &[ProviderDefinition],
    mut install_one: impl FnMut(&Path, &str, &str) -> Result<PathBuf, String>,
    mut installed: impl FnMut(String),
) -> Vec<String> {
    let mut providers_by_adapter: BTreeMap<_, BTreeSet<_>> = BTreeMap::new();
    for provider in providers {
        if let Some(adapter) = npm_package(provider) {
            providers_by_adapter
                .entry(adapter)
                .or_default()
                .insert(&provider.id);
        }
    }

    let mut problems = Vec::new();
    for ((package, version), ids) in providers_by_adapter {
        if entry(home, &package, &version).is_some() {
            continue;
        }
        match install_one(home, &package, &version) {
            Ok(_) => {
                for id in ids {
                    installed(id.clone());
                }
            }
            Err(error) => problems.push(error),
        }
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    fn npx(spec: &str) -> ProviderDefinition {
        ProviderDefinition {
            id: "claude".into(),
            command: "npx.cmd".into(),
            args: vec!["-y".into(), spec.into(), "--flag".into()],
            env: Default::default(),
            login_hint: None,
        }
    }

    #[test]
    fn installation_notifies_each_provider_once_and_only_for_its_successful_version() {
        let home = tempfile::tempdir().unwrap();
        let first = npx("@scope/adapter@1.2.3");
        let mut other = npx("@scope/adapter@1.2.4");
        other.id = "other".into();
        let mut notified = Vec::new();
        let errors = install_missing(
            home.path(),
            &[first.clone(), first, other.clone(), other],
            |home, package, version| match version {
                "1.2.3" => Ok(folder(home, package, version)),
                _ => Err(format!("failed {version}")),
            },
            |id| notified.push(id),
        );
        assert_eq!(notified, ["claude"]);
        assert_eq!(errors, ["failed 1.2.4"]);
    }

    #[test]
    fn only_exact_npx_packages_are_installed() {
        assert_eq!(
            npm_package(&npx("@agentclientprotocol/claude-agent-acp@0.115.1")),
            Some((
                "@agentclientprotocol/claude-agent-acp".into(),
                "0.115.1".into()
            ))
        );
        for version in ["1", "1.2", "1.2.3.4", "1.2.03", "1.2.x", "^1.2.3", "latest"] {
            assert_eq!(npm_package(&npx(&format!("@scope/thing@{version}"))), None);
        }
        assert_eq!(npm_package(&npx("@scope/thing")), None);
        let agy = ProviderDefinition {
            command: "agy".into(),
            ..npx("x@1.0.0")
        };
        assert_eq!(npm_package(&agy), None);
    }

    #[test]
    fn an_installed_adapter_starts_with_node_and_keeps_its_arguments() {
        let home = tempfile::tempdir().unwrap();
        let package = "@scope/adapter";
        let root = folder(home.path(), package, "1.2.3")
            .join("node_modules")
            .join("@scope")
            .join("adapter");
        std::fs::create_dir_all(root.join("dist")).unwrap();
        std::fs::write(root.join("dist").join("index.js"), "").unwrap();
        let provider = npx("@scope/adapter@1.2.3");

        // Another version installed does not count.
        std::fs::write(
            root.join("package.json"),
            r#"{"version": "1.2.2", "bin": {"adapter": "dist/index.js"}}"#,
        )
        .unwrap();
        assert_eq!(
            resolve(home.path(), std::slice::from_ref(&provider)),
            std::slice::from_ref(&provider)
        );

        std::fs::write(
            root.join("package.json"),
            r#"{"version": "1.2.3", "bin": {"adapter": "./dist/index.js"}}"#,
        )
        .unwrap();
        let resolved = resolve(home.path(), &[provider]).remove(0);
        assert_eq!(resolved.command, "node");
        assert_eq!(
            resolved.args,
            [
                root.join("dist").join("index.js").display().to_string(),
                "--flag".to_owned()
            ]
        );
    }
}
