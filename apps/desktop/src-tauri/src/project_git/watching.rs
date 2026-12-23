//! Reads what a watched pull request needs through the GitHub CLI.
use super::*;
use harness_core::automations::{Check, Outcome, PullState, Remark};

const WATCHED: &str = "number,state,title,headRefOid,statusCheckRollup";

/// The repository a thread's project belongs to, and one of its open pull requests.
pub(crate) fn find(project: &std::path::Path, number: u32) -> Result<(String, String)> {
    let repository = remote::resolve(project)?;
    let pull = json(
        &repository,
        &["pr", "view", &number.to_string(), "--json", WATCHED],
    )?;
    if text(&pull, "state") != "OPEN" {
        return Err("This pull request is closed.".into());
    }
    Ok((repository, text(&pull, "title").to_owned()))
}

pub(crate) fn read(repository: &str, number: u32, since: &str) -> Result<PullState> {
    let (host, slug) = target(repository);
    let pull = json(
        repository,
        &["pr", "view", &number.to_string(), "--json", WATCHED],
    )?;
    let mut state = PullState {
        open: text(&pull, "state") == "OPEN",
        title: text(&pull, "title").into(),
        head: text(&pull, "headRefOid").into(),
        checks: rows(&pull["statusCheckRollup"]).map(check).collect(),
        remarks: Vec::new(),
    };
    if !state.open {
        return Ok(state);
    }
    let me = pages(host, "user")?;
    let me = me.first().map_or("", |user| text(user, "login")).to_owned();
    // GitHub takes no `since` for reviews.
    let since = since.get(..19).unwrap_or(since);
    for (kind, path) in [
        (
            "comment",
            format!("repos/{slug}/issues/{number}/comments?per_page=100&since={since}Z"),
        ),
        (
            "line",
            format!("repos/{slug}/pulls/{number}/comments?per_page=100&since={since}Z"),
        ),
        (
            "review",
            format!("repos/{slug}/pulls/{number}/reviews?per_page=100"),
        ),
    ] {
        let found = pages(host, &path)?;
        state
            .remarks
            .extend(found.iter().filter_map(|row| remark(kind, row, &me)));
    }
    Ok(state)
}

/// Every row of a paginated answer. Older CLI versions print one array per page.
fn pages(host: &str, path: &str) -> Result<Vec<Value>> {
    let mut command = github(host);
    command.args(["api", "--hostname", host, "--paginate", path]);
    parse_pages(&output(command)?)
}

fn parse_pages(text: &str) -> Result<Vec<Value>> {
    let mut found = Vec::new();
    for page in serde_json::Deserializer::from_str(text).into_iter::<Value>() {
        match page.map_err(|error| error.to_string())? {
            Value::Array(rows) => found.extend(rows),
            row => found.push(row),
        }
    }
    Ok(found)
}

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

/// A check run has a status and a conclusion, a commit status only a state.
fn check(row: &Value) -> Check {
    let result = match (text(row, "state"), text(row, "status")) {
        ("", "COMPLETED") => text(row, "conclusion"),
        ("", _) => "PENDING",
        (state, _) => state,
    };
    let first = |keys: [&str; 2]| {
        keys.iter()
            .map(|key| text(row, key))
            .find(|value| !value.is_empty())
            .unwrap_or_default()
            .to_owned()
    };
    Check {
        name: first(["name", "context"]),
        link: first(["detailsUrl", "targetUrl"]),
        outcome: match result {
            "PENDING" | "EXPECTED" => Outcome::Pending,
            "FAILURE" | "ERROR" | "TIMED_OUT" | "STARTUP_FAILURE" => Outcome::Failed,
            "SUCCESS" => Outcome::Passed,
            "SKIPPED" | "NEUTRAL" => Outcome::Skipped,
            _ => Outcome::Inconclusive,
        },
    }
}

fn remark(kind: &str, row: &Value, me: &str) -> Option<Remark> {
    let state = text(row, "state");
    let body = text(row, "body").trim();
    let author = text(&row["user"], "login");
    let place = match kind {
        "line" => {
            let line = row["line"].as_u64().or(row["original_line"].as_u64());
            Some(match line {
                Some(line) => format!("{}:{line}", text(row, "path")),
                None => text(row, "path").to_owned(),
            })
        }
        "review" => Some(match state {
            "CHANGES_REQUESTED" => "Requested changes".to_owned(),
            "APPROVED" => "Approved".to_owned(),
            _ => "Review".to_owned(),
        }),
        _ => None,
    };
    // A review without words only holds its line comments, or an approval.
    if state == "PENDING" || (body.is_empty() && state != "CHANGES_REQUESTED") {
        return None;
    }
    Some(Remark {
        id: format!("{kind}-{}", row["id"].as_u64()?),
        author: author.to_owned(),
        trusted: matches!(
            text(row, "author_association"),
            "OWNER" | "MEMBER" | "COLLABORATOR"
        ),
        own: !me.is_empty() && author.eq_ignore_ascii_case(me),
        at: if kind == "review" {
            text(row, "submitted_at")
        } else {
            text(row, "created_at")
        }
        .to_owned(),
        place,
        body: body.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_check_runs_and_commit_statuses() {
        for (row, outcome) in [
            (
                json!({"name":"a","status":"IN_PROGRESS","conclusion":""}),
                Outcome::Pending,
            ),
            (
                json!({"name":"a","status":"COMPLETED","conclusion":"FAILURE"}),
                Outcome::Failed,
            ),
            // A newer push cancels the older run.
            (
                json!({"name":"a","status":"COMPLETED","conclusion":"CANCELLED"}),
                Outcome::Inconclusive,
            ),
            (json!({"context":"a","state":"PENDING"}), Outcome::Pending),
            (json!({"context":"a","state":"ERROR"}), Outcome::Failed),
            (json!({"context":"a","state":"SUCCESS"}), Outcome::Passed),
        ] {
            let read = check(&row);
            assert_eq!((read.name.as_str(), read.outcome), ("a", outcome), "{row}");
        }
    }

    #[test]
    fn keeps_who_wrote_a_comment_and_where() {
        let row = json!({
            "id": 5, "user": {"login": "Robin"}, "author_association": "OWNER",
            "created_at": "2026-12-22T10:00:00Z", "path": "src/a.rs", "line": 12, "body": " Rename "
        });
        let line = remark("line", &row, "robin").unwrap();
        assert_eq!((line.id.as_str(), line.body.as_str()), ("line-5", "Rename"));
        assert_eq!(line.place.as_deref(), Some("src/a.rs:12"));
        assert!(line.own && line.trusted);
        for association in ["NONE", "CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR"] {
            let mut stranger = row.clone();
            stranger["author_association"] = association.into();
            assert!(!remark("comment", &stranger, "").unwrap().trusted);
        }
    }

    #[test]
    fn leaves_out_reviews_that_say_nothing() {
        let review = |state: &str, body: &str| {
            json!({"id": 1, "user": {"login": "a"}, "state": state, "body": body,
                "author_association": "MEMBER", "submitted_at": "2026-12-22T10:00:00Z"})
        };
        assert!(remark("review", &review("COMMENTED", ""), "").is_none());
        assert!(remark("review", &review("APPROVED", ""), "").is_none());
        assert!(remark("review", &review("PENDING", "draft"), "").is_none());
        let asked = remark("review", &review("CHANGES_REQUESTED", ""), "").unwrap();
        assert_eq!(asked.place.as_deref(), Some("Requested changes"));
        assert_eq!(asked.at, "2026-12-22T10:00:00Z");
    }

    #[test]
    fn joins_pages_however_the_cli_prints_them() {
        assert_eq!(parse_pages("[1,2][3]").unwrap().len(), 3);
        assert_eq!(parse_pages("[1,2,3]\n").unwrap().len(), 3);
        assert_eq!(parse_pages("{\"login\":\"a\"}").unwrap().len(), 1);
        assert!(parse_pages("[1,").is_err());
    }
}
