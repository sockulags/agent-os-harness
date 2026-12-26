mod assignments;
pub(crate) mod open;
mod remote;
pub(crate) mod watching;
use crate::threads::Threads;
use harness_contracts::{IssueHit, ProjectGit, ProjectIssue, ProjectPull, ReviewedPull};
use remote::{github, target};
use serde_json::Value;
use std::{path::PathBuf, process::Command, sync::Arc};
use tauri::State;

type Shared<'a> = State<'a, Arc<Threads>>;
type Result<T> = std::result::Result<T, String>;

const FIELDS: &str = "number,state,title,body,baseRefName,headRefName,headRefOid,isDraft,mergeStateStatus,reviewDecision,closingIssuesReferences,statusCheckRollup,isCrossRepository";

/// A folder that is gone fails the same way as a program that is not installed.
fn not_run(command: &Command, error: &std::io::Error) -> String {
    command
        .get_current_dir()
        .and_then(harness_core::folders::trouble)
        .unwrap_or_else(|| {
            let program = command.get_program().to_string_lossy();
            format!("could not run {program}: {error}")
        })
}

fn output(mut command: Command) -> Result<String> {
    let out = harness_acp::no_window(&mut command)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_PAGER", "cat")
        .env("NO_COLOR", "1")
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| not_run(&command, &error))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn gh(repo: &str, args: &[&str]) -> Result<String> {
    let (host, slug) = target(repo);
    let mut command = github(host);
    command
        .args(args)
        .args(["--repo", &format!("{host}/{slug}")]);
    output(command)
}

fn json(repo: &str, args: &[&str]) -> Result<Value> {
    serde_json::from_str(&gh(repo, args)?).map_err(|e| e.to_string())
}

async fn project<T: Send + 'static>(
    threads: Shared<'_>,
    id: String,
    task: impl FnOnce(String, PathBuf) -> Result<T> + Send + 'static,
) -> Result<T> {
    let store = threads.deps().store();
    tauri::async_runtime::spawn_blocking(move || {
        let path = store
            .meta(&id)
            .map_err(|e| e.to_string())?
            .project
            .ok_or("No project")?;
        let path = PathBuf::from(path);
        task(remote::resolve(&path)?, path)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn text<'a>(data: &'a Value, key: &str) -> &'a str {
    data[key].as_str().unwrap_or_default()
}

/// Whether a check has said no. The others may still run.
fn failing(value: &Value) -> bool {
    value["statusCheckRollup"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|check| {
            ["conclusion", "state"].iter().any(|key| {
                matches!(
                    text(check, key),
                    "FAILURE"
                        | "ERROR"
                        | "TIMED_OUT"
                        | "CANCELLED"
                        | "ACTION_REQUIRED"
                        | "STARTUP_FAILURE"
                )
            })
        })
}

fn parse_pull(value: &Value) -> Result<ProjectPull> {
    let status = text(value, "mergeStateStatus");
    let blocked = if text(value, "state") != "OPEN" {
        Some("Closed")
    } else if value["isDraft"] != false {
        Some("Draft")
    } else if matches!(
        text(value, "reviewDecision"),
        "CHANGES_REQUESTED" | "REVIEW_REQUIRED"
    ) {
        Some("Review required")
    } else if status != "CLEAN" {
        Some(match status {
            "DIRTY" => "Merge conflicts",
            "BEHIND" => "Update branch",
            "BLOCKED" => "Blocked by GitHub",
            "UNSTABLE" if failing(value) => "Checks failed",
            "UNSTABLE" => "Checks running",
            _ => "Refresh to check merge status",
        })
    } else {
        None
    };
    let number = value["number"]
        .as_u64()
        .and_then(|n| n.try_into().ok())
        .ok_or("Missing PR number")?;
    let head = text(value, "headRefOid");
    if head.len() != 40
        || !head.bytes().all(|b| b.is_ascii_hexdigit())
        || text(value, "baseRefName").is_empty()
    {
        return Err("Incomplete pull request version.".into());
    }
    Ok(ProjectPull {
        number,
        verification: None,
        fork: value["isCrossRepository"] != false,
        title: text(value, "title").into(),
        body: text(value, "body").into(),
        base: text(value, "baseRefName").into(),
        branch: text(value, "headRefName").into(),
        head: head.into(),
        blocked: blocked.map(String::from),
        depends_on: None,
        issues: value["closingIssuesReferences"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|i| i["number"].as_u64()?.try_into().ok())
            .collect(),
        checks: value["statusCheckRollup"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|check| {
                let name = check["name"]
                    .as_str()
                    .unwrap_or_else(|| text(check, "context"));
                let state = ["conclusion", "state", "status"]
                    .iter()
                    .map(|k| text(check, k))
                    .find(|v| !v.is_empty())
                    .unwrap_or("UNKNOWN");
                format!("{name} · {state}")
            })
            .collect(),
    })
}

fn ordered(values: &[Value]) -> Result<Vec<ProjectPull>> {
    let mut rows = values.iter().map(parse_pull).collect::<Result<Vec<_>>>()?;
    for row in &mut rows {
        row.depends_on = values
            .iter()
            .find(|other| other["isCrossRepository"] == false && other["headRefName"] == row.base)
            .and_then(|v| v["number"].as_u64()?.try_into().ok())
            .filter(|n| *n != row.number);
    }
    let mut sorted = Vec::new();
    while !rows.is_empty() {
        let next = rows
            .iter()
            .position(|row| {
                !rows
                    .iter()
                    .any(|other| row.depends_on == Some(other.number))
            })
            .unwrap_or(0);
        sorted.push(rows.remove(next));
    }
    Ok(sorted)
}

#[tauri::command]
pub async fn git_project(
    threads: Shared<'_>,
    allowed: State<'_, crate::media::Allowed>,
    id: String,
) -> Result<ProjectGit> {
    let store = threads.deps().store();
    let thread = id.clone();
    let data = project(threads, id.clone(), move |repository, path| {
        let mut cmd = Command::new("git");
        cmd.current_dir(&path).args(["branch", "--show-current"]);
        let branch = output(cmd)?.trim().to_string();
        // The CLI defaults to the latest thirty. Omitting parents would change merge order.
        let (host,slug) = target(&repository);
        let (owner, name) = slug.split_once('/').ok_or("Missing repository")?;
        let mut count = github(host);
        count.args(["api", "graphql", "--hostname", host, "-f",
            "query=query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN){totalCount}}}",
            "-f", &format!("owner={owner}"), "-f", &format!("name={name}"),
            "--jq", ".data.repository.pullRequests.totalCount"]);
        let limit = output(count)?.trim().parse::<usize>().map_err(|_| "Cannot read PR count")?.max(1);
        let data = json(
            &repository,
            &["pr", "list", "--state", "open", "--limit", &limit.to_string(), "--json", FIELDS],
        )?;
        let mut pulls = ordered(data.as_array().ok_or("Expected pull requests")?)?;
        if let Some(row) = pulls.iter_mut().find(|row| row.branch == branch && !row.fork)
            && let Some(state) = store.run_state(&thread).map_err(|e| e.to_string())? {
            row.verification = harness_core::proof::for_review(&path, &state, &row.head);
        }
        let assigned_issues=assignments::active(&store,&path,&repository,&pulls);
        Ok(ProjectGit {
            assigned_issues,
            repository,
            branch,
            pulls,
        })
    })
    .await?;
    allowed.allow_proof(
        &id,
        data.pulls
            .iter()
            .filter_map(|row| row.verification.as_ref())
            .flat_map(|proof| proof.files.iter()),
    );
    Ok(data)
}

#[tauri::command]
pub async fn git_search_issues(
    threads: Shared<'_>,
    id: String,
    query: String,
) -> Result<Vec<IssueHit>> {
    project(threads, id, move |repo, _| {
        let term = query.trim();
        if term.is_empty() || term.contains([':', '"']) || term.chars().any(char::is_control) {
            return Err("Enter words or an issue number.".into());
        }
        let items = gh(
            &repo,
            &[
                "issue",
                "list",
                "--state",
                "all",
                "--search",
                &format!("\"{term}\""),
                "--json",
                "number,title",
            ],
        )?;
        serde_json::from_str(&items).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn git_issue(threads: Shared<'_>, id: String, number: u32) -> Result<ProjectIssue> {
    project(threads, id, move |repo, _| {
        let item = json(
            &repo,
            &[
                "issue",
                "view",
                &number.to_string(),
                "--json",
                "title,body,comments",
            ],
        )?;
        Ok(ProjectIssue {
            number,
            title: text(&item, "title").into(),
            body: text(&item, "body").into(),
            comments: item["comments"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|c| format!("{} · {}", text(&c["author"], "login"), text(c, "body")))
                .collect(),
        })
    })
    .await
}

fn verify(repo: &str, expected: &ReviewedPull, actual: &ProjectPull) -> Result<()> {
    if repo != expected.repository
        || actual.number != expected.number
        || actual.head != expected.head
        || actual.base != expected.base
    {
        return Err("The repository, target or revision changed. Refresh and review again.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn git_diff(threads: Shared<'_>, id: String, pull: ReviewedPull) -> Result<String> {
    project(threads, id, move |repo, _| {
        let number = pull.number.to_string();
        let diff = gh(&repo, &["pr", "diff", &number, "--color", "never"])?;
        let current = parse_pull(&json(&repo, &["pr", "view", &number, "--json", FIELDS])?)?;
        verify(&repo, &pull, &current)?;
        Ok(diff)
    })
    .await
}

#[tauri::command]
pub async fn git_compare(
    threads: Shared<'_>,
    id: String,
    pull: ReviewedPull,
    previous: String,
) -> Result<String> {
    project(threads, id, move |repo, _| {
        if repo != pull.repository
            || [&previous, &pull.head]
                .iter()
                .any(|sha| sha.len() != 40 || !sha.bytes().all(|c| c.is_ascii_hexdigit()))
        {
            return Err("Invalid comparison.".into());
        }
        let (host, slug) = target(&repo);
        let mut cmd = github(host);
        cmd.args([
            "api",
            "--hostname",
            host,
            "-H",
            "Accept: application/vnd.github.diff",
            &format!("repos/{slug}/compare/{previous}...{}", pull.head),
        ]);
        output(cmd)
    })
    .await
}

#[tauri::command]
pub async fn git_merge(threads: Shared<'_>, id: String, pull: ReviewedPull) -> Result<()> {
    project(threads, id, move |repo, _| {
        let number = pull.number.to_string();
        let current = parse_pull(&json(&repo, &["pr", "view", &number, "--json", FIELDS])?)?;
        verify(&repo, &pull, &current)?;
        if let Some(reason) = current.blocked {
            return Err(reason);
        }
        let (host, slug) = target(&repo);
        let mut cmd = github(host);
        cmd.args([
            "api",
            "--hostname",
            host,
            "--method",
            "PUT",
            &format!("repos/{slug}/pulls/{number}/merge"),
            "-f",
            &format!("sha={}", current.head),
        ]);
        let result: Value = serde_json::from_str(&output(cmd)?).map_err(|e| e.to_string())?;
        if result["merged"] != true {
            return Err(text(&result, "message").to_string());
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn exact_remote_and_reviewed_version_only() {
        let repository = |url: &str| remote::identity(url, |_| false);
        assert_eq!(repository("git@github.com:org/app.git").unwrap(), "org/app");
        for bad in [
            "https://github.com.example/org/app",
            "https://github.com/org/../app",
            "https://github.com/../app",
        ] {
            assert!(repository(bad).is_err());
        }
        let row = |n, branch, base| json!({"number":n,"baseRefName":base,"headRefName":branch,"state":"OPEN","isDraft":false,"isCrossRepository":false,"headRefOid":"a".repeat(40),"mergeStateStatus":"CLEAN"});
        let rows = ordered(&[row(2, "feature", "parent"), row(1, "parent", "main")]).unwrap();
        assert_eq!(rows[0].number, 1);
        assert_eq!(rows[1].depends_on, Some(1));
        let mut reviewed = ReviewedPull {
            repository: "org/app".into(),
            number: 1,
            base: "main".into(),
            head: "a".repeat(40),
        };
        assert!(verify("org/app", &reviewed, &rows[0]).is_ok());
        assert!(verify("other/app", &reviewed, &rows[0]).is_err());
        assert!(verify("git.example.com/org/app", &reviewed, &rows[0]).is_err());
        reviewed.base = "release".into();
        assert!(verify("org/app", &reviewed, &rows[0]).is_err());
        reviewed.base = "main".into();
        reviewed.head = "b".repeat(40);
        assert!(verify("org/app", &reviewed, &rows[0]).is_err());
    }
}
