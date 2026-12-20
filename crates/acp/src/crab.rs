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
}

impl Mode {
    pub fn agents(self) -> bool {
        matches!(self, Self::Agents | Self::All)
    }
    pub fn checks(self) -> bool {
        matches!(self, Self::Checks | Self::All)
    }
}

fn parse(value: Option<&str>) -> io::Result<Mode> {
    match value {
        None | Some("manual") => Ok(Mode::Manual),
        Some("checks") => Ok(Mode::Checks),
        Some("agents") => Ok(Mode::Agents),
        Some("all") => Ok(Mode::All),
        _ => Err(io::Error::other(
            "HARNESS_CRAB_MODE must be manual, checks, agents or all",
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

pub(crate) fn adapter(definition: &ProviderDefinition) -> io::Result<(Command, bool)> {
    let managed = mode()?.agents();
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
        cmd.args([
            "--agents",
            "exec",
            "--label",
            &label("agent", &definition.id),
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
