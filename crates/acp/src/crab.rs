//! Management is a launch-time operator decision, never a project setting.
use harness_contracts::ProviderDefinition;
use std::{io, path::PathBuf};
use tokio::process::Command;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Manual,
    Checks,
    Agents,
    All,
    Auto,
}

impl Mode {
    pub fn agents(self) -> bool {
        matches!(self, Self::Agents | Self::All | Self::Auto)
    }
    pub fn checks(self) -> bool {
        matches!(self, Self::Checks | Self::All | Self::Auto)
    }
}

fn parse(value: Option<&str>) -> io::Result<Mode> {
    match value {
        None | Some("manual") => Ok(Mode::Manual),
        Some("checks") => Ok(Mode::Checks),
        Some("agents") => Ok(Mode::Agents),
        Some("all") => Ok(Mode::All),
        Some("auto") => Ok(Mode::Auto),
        _ => Err(io::Error::other(
            "HARNESS_CRAB_MODE must be manual, checks, agents, all or auto",
        )),
    }
}

pub fn mode() -> io::Result<Mode> {
    let value = std::env::var_os("HARNESS_CRAB_MODE");
    parse(value.as_ref().map(|s| s.to_str().unwrap_or_default()))
}

pub fn binary() -> io::Result<PathBuf> {
    let path = PathBuf::from(std::env::var_os("HARNESS_CRAB_EXE").unwrap_or_default());
    if !path.is_absolute()
        || !path.is_file()
        || (cfg!(windows)
            && !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe")))
    {
        return Err(io::Error::other(
            "Set HARNESS_CRAB_EXE to the absolute path of the installed CrabOS binary.",
        ));
    }
    Ok(path)
}

pub fn label(kind: &str, name: &str) -> String {
    let public: String = name
        .chars()
        .take(80)
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("harness-{kind}/{public}")
}

// Keep the full ledger ID. A label is display metadata, never cancellation authority.
// Only publish the generated ID shape, never arbitrary strings from a project.
pub fn owned_label(mode: Mode, kind: &str, name: &str, thread: Option<&str>) -> String {
    let mut result = label(kind, name);
    if mode == Mode::Auto
        && let Some(id) = thread
        && (24..=41).contains(&id.len())
        && id.is_ascii()
        && id.starts_with('t')
        && id[1..15].bytes().all(|b| b.is_ascii_digit())
        && id.as_bytes()[15] == b'-'
        && id[16..24].bytes().all(|b| b.is_ascii_hexdigit())
        && (id.len() == 24
            || (id.len() > 25
                && id.as_bytes()[24] == b'-'
                && id[25..].bytes().all(|b| b.is_ascii_hexdigit())))
    {
        result.truncate(100 - 1 - id.len());
        result.push('@');
        result.push_str(id);
    }
    result
}

// Starting the wrapper can succeed even if the actual provider is missing.
// Preserve the ACP spawn error at this boundary, before opening the pipes.
fn check_provider(
    definition: &ProviderDefinition,
    cwd: Option<&std::path::Path>,
) -> io::Result<()> {
    let program = std::path::Path::new(&definition.command);
    let valid = |path: PathBuf| {
        if path.is_file() {
            return true;
        }
        if cfg!(windows) && path.extension().is_none() {
            if path.with_extension("exe").is_file() {
                return true;
            }
            if matches!(definition.command.as_str(), "npm" | "npx" | "yarn" | "pnpm") {
                return path.with_extension("cmd").is_file();
            }
        }
        false
    };
    let base = cwd.unwrap_or_else(|| std::path::Path::new("."));
    let found = if program.components().count() > 1 {
        valid(base.join(program))
    } else {
        let path = definition
            .env
            .iter()
            .find(|(k, _)| {
                if cfg!(windows) {
                    k.eq_ignore_ascii_case("PATH")
                } else {
                    *k == "PATH"
                }
            })
            .map(|(_, v)| std::ffi::OsString::from(v))
            .or_else(|| std::env::var_os("PATH"))
            .unwrap_or_default();
        std::env::split_paths(&path).any(|dir| valid(base.join(dir).join(program)))
    };
    if found {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::NotFound,
            "provider executable not found",
        ))
    }
}

pub(crate) fn adapter(
    definition: &ProviderDefinition,
    cwd: Option<&std::path::Path>,
    thread: Option<&str>,
) -> io::Result<(Command, bool)> {
    let mode = mode()?;
    let managed = mode.agents();
    let mut command = if managed {
        // The supervisor uses the operator's queue, before applying provider settings.
        if definition.env.keys().any(|key| {
            let key = key.to_ascii_uppercase();
            key.starts_with("CRAB_")
                || key.starts_with("HARNESS_CRAB_")
                || matches!(
                    key.as_str(),
                    "HOME" | "USERPROFILE" | "HOMEDRIVE" | "HOMEPATH"
                )
        }) {
            return Err(io::Error::other(
                "managed adapters cannot override the CrabOS queue or home directory",
            ));
        }
        let mut cmd = Command::new(binary()?);
        check_provider(definition, cwd)?;
        cmd.args([
            "--agents",
            "exec",
            "--label",
            &owned_label(mode, "agent", &definition.id, thread),
            "--",
            &definition.command,
        ]);
        cmd
    } else {
        Command::new(&definition.command)
    };
    command.args(&definition.args).envs(&definition.env);
    Ok((command, managed))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn thread_labels_remain_distinct_and_bounded() {
        let mode = parse(Some("auto")).unwrap();
        assert!(mode.agents() && mode.checks());
        let id = "t20261220214500-abcd1234";
        let name = &"x".repeat(120);
        let label = owned_label(mode, "agent", name, Some(id));
        assert_eq!(label.len(), 100);
        assert!(label.ends_with(&format!("@{id}")));
        assert_eq!(
            owned_label(mode, "check", "x@y", Some(id)),
            format!("harness-check/x_y@{id}")
        );
        let concurrent = format!("{id}-1a");
        assert_eq!(
            owned_label(mode, "agent", "x", Some(&concurrent)),
            format!("harness-agent/x@{concurrent}")
        );
        for (m, t) in [
            (Mode::All, Some(id)),
            (mode, None),
            (mode, Some("private/name")),
        ] {
            assert_eq!(owned_label(m, "agent", "x", t), "harness-agent/x");
        }
    }

    #[test]
    fn management_is_explicit_and_never_uses_an_unknown_mode() {
        assert_eq!(parse(None).unwrap(), Mode::Manual);
        assert!(parse(Some("all")).unwrap().checks());
        assert!(parse(Some("all")).unwrap().agents());
        assert!(!parse(Some("agents")).unwrap().checks());
        assert!(!parse(Some("checks")).unwrap().agents());
        assert!(parse(Some("check")).is_err());
        assert_eq!(label("check", "lint\n--"), "harness-check/lint_--");
        assert!(label("agent", &"å".repeat(200)).len() <= 100);
    }
}
