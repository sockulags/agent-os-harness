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

pub fn project(entries: &[LedgerEntry], saved_revision: u64) -> Option<Vec<GraphNode>> {
    work(entries, saved_revision).nodes
}

pub(crate) struct Work<'a> {
    pub nodes: Option<Vec<GraphNode>>,
    pub previous: BTreeSet<&'a str>,
}

impl Work<'_> {
    pub fn steps<'a>(
        &'a self,
        plan: &'a crate::run_gate::PlanReplay<'_>,
    ) -> impl Iterator<Item = (&'a str, &'a str)> {
        self.nodes
            .iter()
            .flatten()
            .map(|n| (n.task.text.as_str(), n.status.as_str()))
            .chain(plan.steps().filter(|_| self.nodes.is_none()))
    }
}

fn progress(task: &TaskLink) -> &str {
    match task.status.as_deref() {
        Some("inProgress") => "in_progress",
        Some(status) => status,
        None => "pending",
    }
}

// A list rewrite can carry old statuses for every sibling. Only a change to this
// step or naming the finished attempt transfers ownership back to the lead.
fn taken_over(old: &TaskLink, new: &TaskLink, worker: &str, state: WorkerState) -> bool {
    state.finished()
        && match new.take_over_from.as_deref() {
            Some(id) => id == worker,
            None => progress(old) != progress(new),
        }
        && match progress(new) {
            "in_progress" => true,
            "completed" => state != WorkerState::Done,
            _ => false,
        }
}

pub(crate) fn work(entries: &[LedgerEntry], saved_revision: u64) -> Work<'_> {
    let mut links: &[TaskLink] = &[];
    let mut latest = BTreeMap::<&String, &String>::new();
    let mut states = BTreeMap::<&String, WorkerState>::new();
    let mut previous = BTreeSet::new();
    let mut revision = 0;
    for entry in entries {
        match &entry.event {
            ThreadEvent::RunEnded { .. } if entry.worker.is_none() => {
                revision = 0;
                links = &[];
                latest.clear();
            }
            ThreadEvent::Plan {
                plan_revision: Some(next),
                ..
            } if entry.worker.is_none() && *next > revision => {
                revision = *next;
                links = &[];
                latest.clear();
            }
            ThreadEvent::TaskLinks {
                links: next,
                plan_revision,
            } if entry.worker.is_none() => {
                let owner_revision = plan_revision.unwrap_or(revision);
                if owner_revision < revision {
                    continue;
                }
                if owner_revision > revision {
                    revision = owner_revision;
                    links = &[];
                    latest.clear();
                }
                let old_links: BTreeMap<_, _> = links.iter().map(|task| (&task.id, task)).collect();
                let mut unchanged = BTreeSet::new();
                for task in next {
                    if let Some(old) = old_links.get(&task.id)
                        && same_task(old, task)
                        && task.depends_on.iter().all(|id| unchanged.contains(id))
                    {
                        unchanged.insert(&task.id);
                        if let Some(worker) = latest.get(&task.id)
                            && let Some(state) = states.get(worker)
                            && taken_over(old, task, worker, *state)
                        {
                            latest.remove(&task.id);
                        }
                    }
                }
                latest.retain(|group, _| unchanged.contains(group));
                links = next;
            }
            ThreadEvent::WorkerFinished { worker, state, .. } => {
                states.insert(worker, *state);
            }
            ThreadEvent::WorkerStarted { worker, .. } => {
                states.insert(worker, WorkerState::Running);
            }
            ThreadEvent::WorkerQueued {
                worker,
                group,
                retry_of,
                ..
            } => {
                if let Some(old) = retry_of {
                    previous.insert(old.as_str());
                }
                if let Some(group) = group
                    && links.iter().any(|t| &t.id == group)
                {
                    // Only the final owner of a linked step counts. A plain group
                    // can contain independent workers, even with identical titles.
                    previous.insert(worker.as_str());
                    latest.insert(group, worker);
                }
            }
            _ => {}
        }
    }
    if links.is_empty() || revision < saved_revision {
        return Work {
            nodes: None,
            previous,
        };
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
        if let Some(id) = owner {
            previous.remove(id.as_str());
        }
        let state = owner.map(|id| states.get(id).copied().unwrap_or(WorkerState::Queued));
        let status = if !waiting.is_empty() {
            "blocked"
        } else {
            match state {
                Some(WorkerState::Done) => "completed",
                Some(WorkerState::Failed) => "failed",
                Some(WorkerState::Stopped) => "stopped",
                Some(WorkerState::Running) => "in_progress",
                Some(WorkerState::Queued) => "queued",
                None => progress(link),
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
            retry: false,
        });
    }
    Work {
        nodes: Some(nodes),
        previous,
    }
}

pub(crate) fn validate_resume(nodes: &[GraphNode], excluded: &[TaskLink]) -> Result<(), String> {
    let open = nodes
        .iter()
        .filter(|n| n.status != "completed")
        .collect::<Vec<_>>();
    let held = excluded.iter().map(|t| &t.id).collect::<BTreeSet<_>>();
    if held.len() != excluded.len()
        || held.len() >= open.len()
        || excluded
            .iter()
            .any(|t| !open.iter().any(|n| same_task(&n.task, t)))
    {
        return Err("The task list changed. Review it before resuming.".into());
    }
    if open
        .iter()
        .any(|n| !held.contains(&n.task.id) && n.task.depends_on.iter().any(|id| held.contains(id)))
    {
        return Err("Resume the prerequisites first.".into());
    }
    Ok(())
}

pub fn check_group(
    entries: &[LedgerEntry],
    group: &str,
    saved_revision: u64,
) -> Result<Option<GraphNode>, String> {
    let node = project(entries, saved_revision)
        .into_iter()
        .flatten()
        .find(|node| node.task.id == group);
    if let Some(node) = &node
        && !node.waiting.is_empty()
    {
        return Err(format!("{group} waits for {}.", node.waiting.join(", ")));
    }
    Ok(node)
}

pub(crate) fn same_task(a: &TaskLink, b: &TaskLink) -> bool {
    a.id == b.id
        && a.text == b.text
        && (a.depends_on == b.depends_on
            || a.depends_on.iter().collect::<BTreeSet<_>>()
                == b.depends_on.iter().collect::<BTreeSet<_>>())
}
#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::Role;

    #[test]
    fn interrupted_proposal_clears_ownership_before_task_links_arrive() {
        let entry = |event| LedgerEntry {
            seq: 0,
            at: String::new(),
            worker: None,
            event,
        };
        let tasks = entry(ThreadEvent::TaskLinks {
            plan_revision: None,
            links: links(&serde_json::json!([
                {"id":"a","text":"Build"}, {"id":"b","text":"Test","dependsOn":["a"]}
            ]))
            .unwrap(),
        });
        let mut events = vec![
            tasks.clone(),
            entry(ThreadEvent::WorkerQueued {
                retry_of: None,
                worker: "w1".into(),
                role: Role::Builder,
                group: Some("a".into()),
                provider: "fake".into(),
                routing_reason: None,
                title: None,
            }),
        ];
        assert_eq!(project(&events, 0).unwrap()[0].owner.as_deref(), Some("w1"));
        assert!(check_group(&events, "b", 0).is_err());
        let proposal = entry(ThreadEvent::Plan {
            plan_revision: Some(2),
            entries: vec!["Other".into()],
            statuses: vec![],
        });
        let mut worker = proposal.clone();
        worker.worker = Some("w1".into());
        events.push(worker);
        assert!(check_group(&events, "b", 0).is_err());
        events.push(proposal);
        assert!(project(&events, 0).is_none());
        assert!(check_group(&events, "b", 0).unwrap().is_none());
        events.push(tasks);
        assert!(project(&events, 0).unwrap()[0].owner.is_none());
    }

    #[test]
    fn failed_prerequisite_blocks_only_dependents_and_retry_preserves_siblings() {
        let links = links(&serde_json::json!([
            {"id":"a","text":"Build"}, {"id":"b","text":"Docs","status":"completed"},
            {"id":"c","text":"Test","dependsOn":["a","b"]}
        ]))
        .unwrap();
        let queued = |id: &str, group: &str| ThreadEvent::WorkerQueued {
            retry_of: None,
            worker: id.into(),
            role: Role::Builder,
            group: Some(group.into()),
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
            entry(ThreadEvent::TaskLinks {
                links,
                plan_revision: None,
            }),
            entry(queued("w1", "a")),
            entry(finished("w1", WorkerState::Failed)),
        ];
        let first = project(&events, 0).unwrap();
        assert!(!first[0].retry);
        assert_eq!(first[2].waiting, ["a"]);
        assert!(check_group(&events, "c", 0).is_err());
        events.push(entry(ThreadEvent::Plan {
            plan_revision: None,
            entries: vec!["Provider progress".into()],
            statuses: vec!["completed".into()],
        }));
        assert_eq!(project(&events, 0).unwrap(), first);
        assert!(check_group(&events, "c", 0).is_err());
        events.push(entry(queued("w2", "a")));
        let mut started = entry(ThreadEvent::WorkerStarted {
            worker: "w2".into(),
            role: Role::Builder,
            provider: "fake".into(),
            model: None,
            model_set: false,
        });
        started.worker = Some("w2".into());
        events.push(started);
        let retrying = project(&events, 0).unwrap();
        assert_eq!(retrying[0].status, "in_progress");
        assert_eq!(retrying[1], first[1]);
        assert!(!retrying[0].retry);
        assert!(check_group(&events, "c", 0).is_err());
        events.push(entry(finished("w2", WorkerState::Done)));
        assert!(check_group(&events, "c", 0).is_ok());
        assert_eq!(project(&events, 0).unwrap()[0].owner.as_deref(), Some("w2"));
        let mut updated: Vec<_> = project(&events, 0)
            .unwrap()
            .into_iter()
            .map(|node| node.task)
            .collect();
        updated[2].status = Some("pending".into());
        events.push(entry(ThreadEvent::TaskLinks {
            plan_revision: None,
            links: updated.clone(),
        }));
        assert_eq!(project(&events, 0).unwrap()[0].owner.as_deref(), Some("w2"));
        events.push(entry(queued("docs", "b")));
        events.push(entry(finished("docs", WorkerState::Done)));
        events.push(entry(queued("tests", "c")));
        events.push(entry(finished("tests", WorkerState::Done)));
        updated[0].text = "Build the replacement".into();
        events.push(entry(ThreadEvent::TaskLinks {
            links: updated,
            plan_revision: None,
        }));
        assert!(
            check_group(&events, "c", 0).is_err(),
            "a previous worker released the replacement"
        );
        let replacement = project(&events, 0).unwrap();
        assert!(replacement[0].owner.is_none());
        assert_eq!(replacement[1].owner.as_deref(), Some("docs"));
        assert!(replacement[2].owner.is_none());
        events.push(entry(queued("w3", "a")));
        events.push(entry(finished("w3", WorkerState::Done)));
        assert!(check_group(&events, "c", 0).is_ok());
    }

    #[test]
    fn selective_resume_respects_dependencies_and_rejects_stale_labels() {
        let tasks = links(&serde_json::json!([
            {"id":"a","text":"Build"}, {"id":"b","text":"Test","dependsOn":["a"]},
            {"id":"c","text":"Docs"}
        ]))
        .unwrap();
        let nodes = tasks
            .iter()
            .map(|task| GraphNode {
                task: task.clone(),
                owner: None,
                status: "pending".into(),
                waiting: vec![],
                retry: false,
            })
            .collect::<Vec<_>>();
        assert!(validate_resume(&nodes, &tasks[..1]).is_err());
        assert!(validate_resume(&nodes, &tasks[..2]).is_ok());
        assert!(validate_resume(&nodes, &tasks).is_err());
        let mut stale = tasks[2].clone();
        stale.text = "Old".into();
        assert!(validate_resume(&nodes, &[stale]).is_err());
    }
}
