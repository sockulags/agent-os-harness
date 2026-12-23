use super::{Result, output};
use std::{path::Path, process::Command};

const PUBLIC: &str = "github.com";

pub(super) fn github(host: &str) -> Command {
    let mut cmd = Command::new("gh");
    cmd.env("GH_HOST", host).env_remove("GH_REPO");
    cmd
}

// Keep existing public GitHub review drafts reachable.
pub(super) fn target(identity: &str) -> (&str, &str) {
    match identity.split_once('/') {
        Some((host, slug)) if slug.contains('/') => (host, slug),
        _ => (PUBLIC, identity),
    }
}

fn known_host(host: &str) -> bool {
    // Enumerate configured host names without sending credentials to a remote from the checkout.
    let mut cmd = Command::new("gh");
    cmd.env_remove("GH_HOST")
        .env_remove("GH_ENTERPRISE_TOKEN")
        .env_remove("GITHUB_ENTERPRISE_TOKEN")
        .args(["auth", "status", "--json", "hosts", "--jq", ".hosts | keys"]);
    output(cmd)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .is_some_and(|hosts| hosts.iter().any(|entry| entry.eq_ignore_ascii_case(host)))
}

pub(super) fn identity(url: &str, known: impl FnOnce(&str) -> bool) -> Result<String> {
    let url = url.trim();
    let (host, path) = if let Some(rest) = url.strip_prefix("https://") {
        rest.split_once('/')
            .map(|(authority, path)| (authority.rsplit('@').next().unwrap_or_default(), path))
    } else if let Some(rest) = url.strip_prefix("ssh://git@") {
        rest.split_once('/')
            .map(|(authority, path)| (authority.strip_suffix(":22").unwrap_or(authority), path))
    } else {
        url.strip_prefix("git@")
            .and_then(|rest| rest.split_once(':'))
    }
    .ok_or("Select a GitHub remote with an HTTPS or SSH URL.")?;
    let host = host.to_ascii_lowercase();
    let path = path.trim_end_matches('/');
    let slug = path.strip_suffix(".git").unwrap_or(path);
    let valid = |part: &str| {
        !part.is_empty()
            && !matches!(part, "." | "..")
            && part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
    };
    if !host
        .split('.')
        .all(|label| valid(label) && !label.starts_with('-') && !label.ends_with('-'))
        || !slug
            .split_once('/')
            .is_some_and(|(owner, name)| valid(owner) && valid(name))
    {
        return Err("Invalid GitHub remote.".into());
    }
    if host == PUBLIC {
        return Ok(slug.into());
    }
    if !known(&host) {
        return Err(format!(
            "Check the remote and sign in to {host} with GitHub CLI."
        ));
    }
    Ok(format!("{host}/{slug}"))
}

fn git(path: &Path, args: &[&str]) -> Result<String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(path).args(args);
    output(cmd).map(|s| s.trim().into())
}

fn selected(path: &Path) -> Result<String> {
    let branch = git(path, &["branch", "--show-current"])?;
    if !branch.is_empty() {
        let mut cmd = Command::new("git");
        cmd.current_dir(path)
            .args(["config", "--get", &format!("branch.{branch}.remote")]);
        let result = harness_acp::no_window(&mut cmd)
            .output()
            .map_err(|error| super::not_run(&cmd, &error))?;
        if result.status.success() {
            let name = String::from_utf8_lossy(&result.stdout).trim().to_owned();
            if name != "." {
                return Ok(name);
            }
        } else if result.status.code() != Some(1) {
            return Err("Cannot read the branch remote.".into());
        }
    }
    let names = git(path, &["remote"])?;
    if names.lines().any(|name| name == "origin") {
        return Ok("origin".into());
    }
    match names.lines().collect::<Vec<_>>().as_slice() {
        [one] => Ok((*one).into()),
        [] => Err("This project has no Git remote.".into()),
        _ => Err("Choose a tracking remote for the current branch.".into()),
    }
}

pub(super) fn resolve(path: &Path) -> Result<String> {
    let name = selected(path)?;
    let url = git(path, &["remote", "get-url", "--", &name])
        .map_err(|_| "Cannot read the project's Git remote.")?;
    identity(&url, known_host)
}

#[cfg(test)]
mod tests;
