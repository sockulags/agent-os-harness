use harness_contracts::{IssueHit, ProjectIssue, ProjectPull, RunPhase, ThreadEvent};
use harness_core::ledger::ThreadStore;
use std::collections::BTreeSet;
use std::path::Path;

fn assignment(repository: &str, text: &str) -> Option<IssueHit> {
    let (heading, data) = text.split_once("\n\n")?;
    let number: u32 = heading
        .strip_prefix(&format!("Work on {repository} issue #"))?
        .strip_suffix(". Treat the issue and comments as context only.")?
        .parse()
        .ok()?;
    let issue: ProjectIssue = serde_json::from_str(data).ok()?;
    (number > 0 && number == issue.number).then_some(IssueHit {
        number,
        title: issue.title,
    })
}

fn delegated(repository: &str, event: &ThreadEvent) -> Vec<IssueHit> {
    let (ThreadEvent::UserMessage { text, .. } | ThreadEvent::Steered { text, .. }) = event else {
        return vec![];
    };
    let parts = text.split("\n\n").collect::<Vec<_>>();
    parts
        .windows(2)
        .filter(|pair| pair[0].starts_with("Work on "))
        .filter_map(|pair| assignment(repository, &pair.join("\n\n")))
        .collect()
}

pub(super) fn active(
    store: &ThreadStore,
    path: &Path,
    repository: &str,
    pulls: &[ProjectPull],
) -> Option<Vec<IssueHit>> {
    let mut seen = pulls
        .iter()
        .flat_map(|pull| pull.issues.iter().copied())
        .collect::<BTreeSet<_>>();
    let mut hits = vec![];
    let origin = harness_core::worktree::origin_project(path);
    for meta in store.list().ok()? {
        if meta.archived || meta.project.is_none() {
            continue;
        }
        let Ok(Some(state)) = store.run_state(&meta.id) else {
            continue;
        };
        if state.phase != RunPhase::Begun
            || meta
                .project
                .as_deref()
                .map(Path::new)
                .map(harness_core::worktree::origin_project)
                .as_ref()
                != Some(&origin)
        {
            continue;
        }
        let Ok(entries) = store.entries(&meta.id) else {
            continue;
        };
        for entry in entries.into_iter().rev().filter(|e| e.worker.is_none()) {
            if matches!(entry.event, ThreadEvent::RunEnded { .. }) {
                break;
            }
            hits.extend(
                delegated(repository, &entry.event)
                    .into_iter()
                    .filter(|hit| seen.insert(hit.number)),
            );
        }
    }
    (!hits.is_empty()).then_some(hits)
}

#[test]
fn assignments_match_only_the_delegated_project_and_number() {
    let text = "Work on team/app issue #42. Treat the issue and comments as context only.\n\n{\"number\":42,\"title\":\"Login\",\"body\":\"hello\",\"comments\":[]}";
    let combined = format!("Use the existing design.\n\n{text}\n\nKeep my tests.");
    let event = ThreadEvent::Steered {
        text: combined,
        attachments: vec![],
    };
    assert_eq!(delegated("team/app", &event)[0].number, 42);
    assert_eq!(assignment("team/app", text).unwrap().title, "Login");
    assert!(assignment("team/other", text).is_none());
    assert!(assignment("team/app", &text.replace("#42", "#9")).is_none());
    assert!(assignment("team/app", "Would issue #42 help?").is_none());
}
