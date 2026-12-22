//! Optional CrabOS client. The launch environment alone selects the binary.
//! Neither project settings nor the webview can supply executable paths.
use harness_contracts::crab::{CrabPhase, CrabQueue};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

fn binary() -> Result<Option<PathBuf>, String> {
    if std::env::var_os("HARNESS_CRAB_EXE").is_none()
        && harness_acp::crab::mode().map_err(|e| e.to_string())? == harness_acp::crab::Mode::Manual
    {
        return Ok(None);
    };
    harness_acp::crab::binary()
        .map(Some)
        .map_err(|e| e.to_string())
}

async fn read_queue(exe: &Path) -> Result<CrabQueue, String> {
    let args: &[&str] = if harness_acp::crab::mode()
        .map_err(|e| e.to_string())?
        .agents()
    {
        &["status", "--json", "--include-agents"]
    } else {
        &["status", "--json"]
    };
    decode(&invoke(exe, args).await?)
}

async fn invoke(exe: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut command = tokio::process::Command::new(exe);
    harness_acp::no_window_async(&mut command);
    command
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let response = tokio::time::timeout(Duration::from_secs(5), command.output())
        .await
        .map_err(|_| "CrabOS did not respond within five seconds.")?
        .map_err(|_| "Could not start CrabOS. Check HARNESS_CRAB_EXE.")?;
    if !response.status.success() {
        return Err("CrabOS could not complete the request. Refresh the queue.".into());
    }
    Ok(response.stdout)
}

fn valid(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn decode(data: &[u8]) -> Result<CrabQueue, String> {
    const MISMATCH: &str = "Unsupported CrabOS queue format. Check the installed version.";
    let q: CrabQueue = serde_json::from_slice(data).map_err(|_| MISMATCH)?;
    if q.version != 1
        || !(1..=256).contains(&q.limit)
        || q.jobs.iter().any(|j| {
            j.pid == 0
                || !valid(&j.id)
                || j.label
                    .as_ref()
                    .is_some_and(|label| label.len() > 100 || label.contains(char::is_control))
        })
    {
        return Err(MISMATCH.into());
    }
    Ok(q)
}

pub async fn snapshot() -> Result<Option<CrabQueue>, String> {
    let Some(exe) = binary()? else {
        return Ok(None);
    };
    read_queue(&exe).await.map(Some)
}

pub async fn cancel(id: &str) -> Result<(), String> {
    if !valid(id) {
        return Err("Invalid CrabOS job.".into());
    }
    let exe = binary()?.ok_or("CrabOS is disabled.")?;
    let q = read_queue(&exe).await?;
    if !q
        .jobs
        .iter()
        .any(|job| job.id == id && job.state != CrabPhase::Stale)
    {
        return Err("The job has already ended. Refresh the queue.".into());
    }
    if harness_acp::crab::mode()
        .map_err(|e| e.to_string())?
        .agents()
    {
        invoke(&exe, &["cancel", "--include-agents", id]).await?;
    } else {
        invoke(&exe, &["cancel", id]).await?;
    }
    Ok(())
}

/// Only a host opt-in enables the bundled inspection server. Never inherit
/// an execution allowlist or command from a project for this connection.
pub(crate) fn servers(
    settings: &[harness_contracts::ExtraMcpServer],
    target: harness_contracts::McpTarget,
    thread: &str,
) -> Result<Vec<harness_acp::schema::McpServer>, String> {
    use harness_acp::schema::{McpServer, McpServerStdio};
    let mut list = crate::mcp::extra_servers(settings, target)?;
    if std::env::var_os("HARNESS_CRAB_SESSION_MCP").is_some_and(|s| s == "1") {
        if settings
            .iter()
            .any(|server| server.name == "crabos-session")
        {
            return Err(
                "The host already provides crabos-session. Rename the extra MCP server.".into(),
            );
        }
        let exe = binary()?.ok_or("Missing CrabOS launcher")?;
        let args = ["mcp", "--session", "--thread", thread]
            .map(String::from)
            .to_vec();
        let mut server = McpServerStdio::new("crabos-session", exe).args(args);
        if let Some(home) = std::env::var_os("CRAB_HOME") {
            let home = PathBuf::from(home);
            if !home.is_absolute() {
                return Err("Use an absolute CRAB_HOME for session inspection.".into());
            }
            server = server.env(vec![harness_acp::schema::EnvVariable::new(
                "CRAB_HOME",
                home.to_str().ok_or("Invalid CRAB_HOME")?,
            )]);
        }
        list.push(McpServer::Stdio(server));
    }
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn automatic_compose_client_counts_are_preserved() {
        let q=decode(br#"{"version":1,"limit":1,"jobs":[{"id":"0123456789abcdef0123456789abcdef","state":"running","postgres":false,"pid":10,"sharing":{"clients":2,"reuses":3,"services":["docs"]}}]}"#).unwrap();
        let group = q.jobs[0].sharing.as_ref().unwrap();
        assert_eq!((group.clients, group.reuses), (2, 3));
        assert_eq!(group.services, ["docs"]);
    }

    #[test]
    fn subset_and_incompatible_queue() {
        let q=decode(br#"{"version":1,"limit":2,"jobs":[{"id":"0123456789abcdef0123456789abcdef","state":"running","postgres":true,"pid":10,"label":"build"}]}"#).unwrap();
        assert_eq!(q.jobs[0].state, CrabPhase::Running);
        assert_eq!(q.jobs[0].parked, None);
        let q=decode(br#"{"version":1,"limit":1,"jobs":[{"id":"0123456789abcdef0123456789abcdef","state":"running","parked":true,"postgres":false,"pid":11}]}"#).unwrap();
        assert_eq!(q.jobs[0].parked, Some(true));
        assert!(
            decode(br#"{"version":1,"limit":2,"jobs":[{"pid":10,"id":"--help","state":"waiting","postgres":false}]}"#)
                .is_err()
        );
        assert!(decode(br#"{"version":2,"limit":2,"jobs":[]}"#).is_err());
    }
    #[tokio::test]
    async fn malformed_id_is_rejected_before_launch() {
        assert_eq!(cancel("../bad").await.unwrap_err(), "Invalid CrabOS job.");
    }
}
