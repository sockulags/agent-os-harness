//! The open pull requests of a project, across its repositories.
use super::*;
use harness_contracts::{OpenPull, RepositoryPulls};

/// More than this no list in a panel can show.
const MOST: &str = "50";

fn found(repository: &str, data: &Value) -> Result<Vec<OpenPull>> {
    let (host, slug) = target(repository);
    let rows = data.as_array().ok_or("Expected pull requests")?;
    rows.iter()
        .map(|row| {
            let pull = parse_pull(row)?;
            Ok(OpenPull {
                url: format!("https://{host}/{slug}/pull/{}", pull.number),
                number: pull.number,
                title: pull.title,
                blocked: pull.blocked,
            })
        })
        .collect()
}

fn look(name: &str, path: &str) -> Option<RepositoryPulls> {
    // A folder that is not on GitHub has no pull requests, which is no problem.
    let repository = remote::resolve(&PathBuf::from(path)).ok()?;
    let answer = json(
        &repository,
        &[
            "pr", "list", "--state", "open", "--limit", MOST, "--json", FIELDS,
        ],
    )
    .and_then(|data| found(&repository, &data));
    let (pulls, problem) = match answer {
        Ok(pulls) => (pulls, None),
        Err(problem) => (Vec::new(), Some(problem)),
    };
    Some(RepositoryPulls {
        name: name.into(),
        path: path.into(),
        repository,
        pulls,
        problem,
    })
}

#[tauri::command]
pub async fn project_pulls(threads: Shared<'_>, id: String) -> Result<Vec<RepositoryPulls>> {
    let home = threads.deps().home;
    tauri::async_runtime::spawn_blocking(move || {
        let project = harness_core::projects::get(&home, &id)?;
        // Each answer takes about a second, so they are asked for together.
        Ok(std::thread::scope(|scope| {
            let asked: Vec<_> = project
                .repositories
                .iter()
                .map(|known| scope.spawn(|| look(&known.name, &known.path)))
                .collect();
            asked
                .into_iter()
                .filter_map(|answer| answer.join().ok().flatten())
                .collect()
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The same for the folders that the given threads work in, by thread.
#[tauri::command]
pub async fn folder_pulls(
    threads: Shared<'_>,
    ids: Vec<String>,
) -> Result<std::collections::BTreeMap<String, RepositoryPulls>> {
    let store = threads.deps().store();
    tauri::async_runtime::spawn_blocking(move || {
        Ok(std::thread::scope(|scope| {
            let asked: Vec<_> = ids
                .into_iter()
                .filter_map(|id| Some((store.meta(&id).ok()?.project?, id)))
                .map(|(path, id)| {
                    scope.spawn(move || {
                        let found = look("", &path)?;
                        Some((id, found))
                    })
                })
                .collect();
            asked
                .into_iter()
                .filter_map(|answer| answer.join().ok().flatten())
                .collect()
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_pull_request_says_what_holds_it_and_where_it_is() {
        let row = |number: u32, status: &str| {
            json!({
                "number": number, "state": "OPEN", "title": "Keep the postcode",
                "isDraft": false, "mergeStateStatus": status, "headRefOid": "a".repeat(40),
                "baseRefName": "main", "headRefName": "address",
            })
        };
        let pulls = found("studio/shop", &json!([row(4, "CLEAN"), row(5, "DIRTY")])).unwrap();
        assert_eq!(pulls[0].blocked, None);
        assert_eq!(pulls[0].url, "https://github.com/studio/shop/pull/4");
        assert_eq!(pulls[1].blocked.as_deref(), Some("Merge conflicts"));
        let other = found("git.example.com/studio/shop", &json!([row(6, "CLEAN")])).unwrap();
        assert_eq!(other[0].url, "https://git.example.com/studio/shop/pull/6");
    }
}
