use harness_contracts::{GraphNode, LedgerEntry, TaskLink, ThreadEvent, WorkerState};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

pub fn links(items: &Value) -> Result<Vec<TaskLink>, String> {
    let Some(items) = items.as_array() else {
        return Ok(vec![]);
    };
    if !items
        .iter()
        .any(|item| item.get("id").is_some() || item.get("dependsOn").is_some())
    {
        return Ok(vec![]);
    }
    let mut seen = BTreeSet::new();
    let mut result = Vec::new();
    for item in items {
        let link: TaskLink = serde_json::from_value(item.clone())
            .map_err(|_| "Give each graph step an id, text and optional dependsOn list.")?;
        if link.id.is_empty()
            || link.id.trim() != link.id
            || link.text.trim().is_empty()
            || seen.contains(&link.id)
        {
            return Err("Each graph step needs a unique nonempty id and text.".into());
        }
        if link.depends_on.iter().any(|id| !seen.contains(id)) {
            return Err(format!(
                "{} must depend only on earlier steps. Check for cycles and missing IDs.",
                link.id
            ));
        }
        seen.insert(link.id.clone());
        result.push(link);
    }
    Ok(result)
}

pub fn project(entries: &[LedgerEntry]) -> Option<Vec<GraphNode>> {
    let main = entries.iter().rev().filter(|entry| entry.worker.is_none());
    let links = main.clone().find_map(|entry| match &entry.event {
        ThreadEvent::TaskLinks { links } => Some(links.as_slice()),
        ThreadEvent::Plan { .. } | ThreadEvent::RunEnded { .. } => Some(&[][..]),
        _ => None,
    })?;
    if links.is_empty() {
        return None;
    }
    let mut latest = BTreeMap::new();
    let mut states = BTreeMap::new();
    for entry in entries.iter().rev().take_while(|entry| {
        entry.worker.is_some() || !matches!(entry.event, ThreadEvent::RunEnded { .. })
    }) {
        match &entry.event {
            ThreadEvent::WorkerFinished { worker, state, .. } => {
                states.entry(worker).or_insert(*state);
            }
            ThreadEvent::WorkerStarted { worker, .. } => {
                states.entry(worker).or_insert(WorkerState::Running);
            }
            ThreadEvent::WorkerQueued {
                worker,
                group: Some(group),
                ..
            } => {
                latest.entry(group).or_insert(worker);
            }
            _ => {}
        }
    }
    let mut done = BTreeSet::new();
    let mut nodes = Vec::new();
    for link in links {
        let waiting: Vec<_> = link
            .depends_on
            .iter()
            .filter(|id| !done.contains(*id))
            .cloned()
            .collect();
        let owner = latest.get(&link.id).copied();
        let state = owner.map(|id| states.get(id).copied().unwrap_or(WorkerState::Queued));
        let status = if !waiting.is_empty() {
            "blocked"
        } else {
            match state {
                Some(WorkerState::Done) => "completed",
                Some(WorkerState::Failed | WorkerState::Stopped) => "failed",
                Some(WorkerState::Running) => "in_progress",
                Some(WorkerState::Queued) => "queued",
                None => link.status.as_deref().unwrap_or("pending"),
            }
        };
        if status == "completed" {
            done.insert(&link.id);
        }
        nodes.push(GraphNode {
            task: link.clone(),
            owner: owner.cloned(),
            status: status.into(),
            waiting,
            retry: owner.is_some() && status == "failed",
        });
    }
    Some(nodes)
}

pub fn check_group(entries: &[LedgerEntry], group: &str) -> Result<(), String> {
    if let Some(node) = project(entries)
        .into_iter()
        .flatten()
        .find(|node| node.task.id == group)
        && !node.waiting.is_empty()
    {
        return Err(format!("{group} waits for {}.", node.waiting.join(", ")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::Role;

    #[test]
    fn failed_prerequisite_blocks_only_dependents_and_retry_preserves_siblings() {
        let links = links(&serde_json::json!([
            {"id":"a","text":"Build"}, {"id":"b","text":"Docs","status":"completed"},
            {"id":"c","text":"Test","dependsOn":["a","b"]}
        ]))
        .unwrap();
        let queued = |id: &str| ThreadEvent::WorkerQueued {
            worker: id.into(),
            role: Role::Builder,
            group: Some("a".into()),
            provider: "fake".into(),
            routing_reason: None,
            title: None,
        };
        let finished = |id: &str, state| ThreadEvent::WorkerFinished {
            worker: id.into(),
            state,
            files: vec![],
            report: String::new(),
        };
        let entry = |event| LedgerEntry {
            seq: 0,
            at: String::new(),
            worker: None,
            event,
        };
        let mut events = vec![
            entry(ThreadEvent::TaskLinks { links }),
            entry(queued("w1")),
            entry(finished("w1", WorkerState::Failed)),
        ];
        let first = project(&events).unwrap();
        assert!(first[0].retry);
        assert_eq!(first[2].waiting, ["a"]);
        assert!(check_group(&events, "c").is_err());
        events.push(entry(queued("w2")));
        let mut started = entry(ThreadEvent::WorkerStarted {
            worker: "w2".into(),
            role: Role::Builder,
            provider: "fake".into(),
            model: None,
            model_set: false,
        });
        started.worker = Some("w2".into());
        events.push(started);
        let retrying = project(&events).unwrap();
        assert_eq!(retrying[0].status, "in_progress");
        assert_eq!(retrying[1], first[1]);
        assert!(!retrying[0].retry);
        assert!(check_group(&events, "c").is_err());
        events.push(entry(finished("w2", WorkerState::Done)));
        assert!(check_group(&events, "c").is_ok());
        assert_eq!(project(&events).unwrap()[0].owner.as_deref(), Some("w2"));
    }
}
