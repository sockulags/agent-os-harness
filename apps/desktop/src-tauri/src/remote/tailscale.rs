//! Gives the server on this computer an HTTPS address inside the user's tailnet. `serve` stays inside the tailnet; the public `funnel` is never used.
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use tokio::io::AsyncReadExt;

const WAIT: Duration = Duration::from_secs(20);

#[derive(Debug, PartialEq)]
pub struct Problem {
    pub text: String,
    pub help: Option<String>,
}

impl Problem {
    pub fn new(text: impl Into<String>, help: Option<&str>) -> Self {
        Self {
            text: text.into(),
            help: help.map(str::to_owned),
        }
    }
}

fn program() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "tailscale.exe"
    } else {
        "tailscale"
    };
    let installed =
        std::env::var_os("ProgramFiles").map(|dir| PathBuf::from(dir).join("Tailscale"));
    let path = std::env::var_os("PATH").unwrap_or_default();
    installed
        .into_iter()
        .chain(std::env::split_paths(&path))
        .map(|dir| dir.join(name))
        .find(|file| file.is_file())
}

/// What the command printed, and whether it ended well in time. `serve` waits for ever when the
/// tailnet has not allowed it, after printing where to allow it.
async fn run(args: &[&str]) -> Result<(bool, String), Problem> {
    let missing = || {
        Problem::new(
            "Install Tailscale on this computer and sign in.",
            Some("https://tailscale.com/download"),
        )
    };
    let mut command = std::process::Command::new(program().ok_or_else(missing)?);
    harness_acp::no_window(&mut command)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let failed = |error: std::io::Error| Problem::new(format!("Tailscale: {error}"), None);
    let mut child = tokio::process::Command::from(command)
        .kill_on_drop(true)
        .spawn()
        .map_err(failed)?;
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let (Some(mut stdout), Some(mut stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return Err(Problem::new("Tailscale gave no output.", None));
    };
    let ended = tokio::time::timeout(WAIT, async {
        let _ = tokio::join!(stdout.read_to_end(&mut out), stderr.read_to_end(&mut err));
        child.wait().await
    })
    .await;
    let ok = matches!(ended, Ok(Ok(status)) if status.success());
    out.extend(err);
    Ok((ok, String::from_utf8_lossy(&out).into_owned()))
}

/// This computer's name in the tailnet.
fn name(status: &str) -> Result<String, Problem> {
    let status: serde_json::Value = serde_json::from_str(status)
        .map_err(|_| Problem::new("Tailscale is not running. Open it on this computer.", None))?;
    if status["BackendState"] != "Running" {
        return Err(Problem::new(
            "Open Tailscale on this computer and sign in.",
            None,
        ));
    }
    status["Self"]["DNSName"]
        .as_str()
        .map(|name| name.trim_end_matches('.').to_owned())
        .filter(|name| !name.is_empty())
        .ok_or_else(|| {
            Problem::new(
                "Turn on MagicDNS in Tailscale.",
                Some("https://login.tailscale.com/admin/dns"),
            )
        })
}

fn refused(output: &str) -> Problem {
    let link = output
        .split_whitespace()
        .find(|word| word.starts_with("https://login.tailscale.com/"));
    match link {
        Some(link) => Problem::new(
            "Allow HTTPS for this computer in Tailscale. Harness continues by itself.",
            Some(link),
        ),
        None => Problem::new(
            format!("Tailscale could not publish Harness. {}", output.trim()),
            Some("https://login.tailscale.com/admin/dns"),
        ),
    }
}

pub async fn publish(port: u16) -> Result<String, Problem> {
    let name = name(&run(&["status", "--json"]).await?.1)?;
    let (ok, output) = run(&[
        "serve",
        "--bg",
        &format!("--https={port}"),
        &format!("http://127.0.0.1:{port}"),
    ])
    .await?;
    if !ok {
        return Err(refused(&output));
    }
    Ok(format!("https://{name}:{port}"))
}

pub async fn withdraw(port: u16) -> Result<(), String> {
    // Without Tailscale there is no address to take back.
    if program().is_none() {
        return Ok(());
    }
    match run(&["serve", &format!("--https={port}"), "off"]).await {
        Ok((ok, output)) => withdrawn(ok, &output),
        Err(problem) => Err(problem.text),
    }
}

fn withdrawn(ok: bool, output: &str) -> Result<(), String> {
    // Nothing was published, as when Tailscale never allowed it.
    if ok || output.contains("handler does not exist") {
        return Ok(());
    }
    Err(match output.trim() {
        "" => "Tailscale did not answer.".into(),
        text => text.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_name_or_says_what_to_do() {
        let running = r#"{"BackendState":"Running","Self":{"DNSName":"pc.tail1.ts.net."}}"#;
        assert_eq!(name(running).unwrap(), "pc.tail1.ts.net");
        let stopped = r#"{"BackendState":"NeedsLogin","Self":{"DNSName":""}}"#;
        assert!(name(stopped).unwrap_err().text.contains("sign in"));
        assert!(
            name("failed to connect")
                .unwrap_err()
                .text
                .contains("not running")
        );
        let unnamed = r#"{"BackendState":"Running","Self":{"DNSName":""}}"#;
        assert!(name(unnamed).unwrap_err().text.contains("MagicDNS"));
    }

    #[test]
    fn an_address_that_never_existed_is_withdrawn() {
        assert!(withdrawn(true, "").is_ok());
        assert!(
            withdrawn(
                false,
                "error: failed to remove web serve: handler does not exist"
            )
            .is_ok()
        );
        assert_eq!(
            withdrawn(false, "access denied\n").unwrap_err(),
            "access denied"
        );
        assert!(withdrawn(false, "").unwrap_err().contains("did not answer"));
    }

    #[test]
    fn passes_on_the_page_that_allows_https() {
        let output = "Serve is not enabled on your tailnet.\nTo enable, visit:\n\n\
            \thttps://login.tailscale.com/f/serve?node=abc\n";
        assert_eq!(
            refused(output).help.as_deref(),
            Some("https://login.tailscale.com/f/serve?node=abc")
        );
        assert!(refused("port in use").text.contains("port in use"));
    }
}
