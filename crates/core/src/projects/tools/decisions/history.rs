//! Only the app records receipts. They contain offsets and digests, never a second
//! copy of the conversation. Resolve both ends against the original ledgers on read.
use super::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize)]
struct Witness {
    offset: u64,
    digest: [u8; 32],
}

impl Witness {
    fn new(offset: u64, text: &str) -> Self {
        Self {
            offset,
            digest: Sha256::digest(text.as_bytes()).into(),
        }
    }

    fn resolve(&self, store: &ThreadStore, id: &str) -> Option<(u64, String, String)> {
        let line = store.input_after(id, self.offset).ok()??;
        let (ThreadEvent::UserMessage { text, .. } | ThreadEvent::Steered { text, .. }) =
            line.event
        else {
            return None;
        };
        (Self::new(self.offset, &text).digest == self.digest).then_some((line.seq, line.at, text))
    }
}

#[derive(Serialize, Deserialize)]
struct SubmissionRecord {
    // Never reclassify old receipts when opening an existing project.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    project_merge: bool,
    assignment: Option<String>,
    source: Witness,
    body_start: usize,
    addressed: Option<String>,
    direct: bool,
    accepted: bool,
    deliveries: BTreeMap<String, Witness>,
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct History {
    project: String,
    chat: String,
    records: Vec<SubmissionRecord>,
    // A membership change ends the earlier delegation.
    start: BTreeMap<String, usize>,
}

fn path(home: &Path, chat: &str) -> PathBuf {
    home.join("project-decisions").join(format!("{chat}.json"))
}

impl History {
    pub(super) fn read(home: &Path, project: &Project) -> Result<Self, String> {
        let store = ThreadStore::new(home.join("threads"));
        let meta = store.meta(&project.chat).map_err(|e| e.to_string())?;
        if meta.archived
            || !meta
                .member
                .is_some_and(|m| m.chat && m.project == project.id)
        {
            return Err("The project chat is unavailable.".into());
        }
        match std::fs::read(path(home, &project.chat)) {
            Ok(bytes) => {
                let history: Self = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
                if history.project != project.id || history.chat != project.chat {
                    return Err("Project history does not match its chat.".into());
                }
                Ok(history)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self {
                project: project.id.clone(),
                chat: project.chat.clone(),
                ..Self::default()
            }),
            Err(e) => Err(e.to_string()),
        }
    }

    pub(super) fn save(&self, home: &Path) -> Result<(), String> {
        std::fs::create_dir_all(home.join("project-decisions")).map_err(|e| e.to_string())?;
        let bytes = serde_json::to_vec(self).map_err(|e| e.to_string())?;
        crate::atomic::replace(&path(home, &self.chat), &bytes, true).map_err(|e| e.to_string())
    }

    pub(super) fn len(&self) -> usize {
        self.records.len()
    }

    pub(super) fn begin(&mut self, input: &Input, body: &str, addressed: Option<String>) {
        self.records.push(SubmissionRecord {
            project_merge: !input.direct
                && input.assignment.is_none()
                && addressed.is_none()
                && input.text == body
                && standing::project_merge(body),
            assignment: input.assignment.clone(),
            source: Witness::new(input.after, &input.text),
            body_start: input.text.len() - body.len(),
            addressed,
            direct: input.direct,
            accepted: false,
            deliveries: BTreeMap::new(),
        });
    }

    pub(super) fn cut(&mut self, id: &str) {
        self.start.insert(id.into(), self.records.len());
    }

    fn record(&mut self, input: &Input) -> Result<&mut SubmissionRecord, String> {
        self.records
            .get_mut(input.index)
            .filter(|last| {
                last.source.offset == input.after
                    && last.source.digest == Witness::new(input.after, &input.text).digest
            })
            .ok_or_else(|| "The project message changed.".into())
    }

    pub(super) fn accept(&mut self, input: &Input) -> Result<(), String> {
        self.record(input)?.accepted = true;
        Ok(())
    }

    pub(super) fn bind(&mut self, route: &Route, id: &str, text: &str) -> Result<(), String> {
        let last = self.record(&route.source)?;
        if !last.accepted || last.deliveries.contains_key(id) {
            return Err("This delivery cannot be bound again.".into());
        }
        // Only a user-selected reply target can narrow the audience of a
        // restriction. An agent's feedback flag cannot hide a cancellation.
        last.deliveries
            .insert(id.into(), Witness::new(route.after, text));
        Ok(())
    }

    pub(super) fn direct(&self, store: &ThreadStore, id: &str, count: usize) -> Vec<String> {
        let start = *self.start.get(id).unwrap_or(&0);
        let mut found: Vec<_> = self
            .records
            .iter()
            .skip(start)
            .rev()
            .filter(|record| record.direct && record.addressed.as_deref() == Some(id))
            .filter_map(|record| record.source.resolve(store, id))
            .map(|(_, _, text)| text)
            .take(count)
            .collect();
        found.reverse();
        found
    }

    pub(super) fn verify(
        &self,
        store: &ThreadStore,
        id: &str,
        project: &Project,
    ) -> Option<String> {
        let meta = store.meta(id).ok()?;
        if meta.archived
            || !meta
                .member
                .is_some_and(|m| !m.chat && m.project == self.project)
        {
            return None;
        }
        let records = self.records.get(*self.start.get(id).unwrap_or(&0)..)?;
        let first = records.iter().position(|record| {
            record.deliveries.contains_key(id) || (record.accepted && record.project_merge)
        })?;
        let mut timeline = Vec::new();
        let mut previous = 0;
        let mut delivered = false;
        let mut standing = None;
        for record in &records[first..] {
            if let Some(selected) = &record.assignment
                && !project.squad.assignments.iter().any(|a| {
                    a.id == *selected
                        && a.members
                            .iter()
                            .any(|m| !m.removed && m.thread.as_deref() == Some(id))
                })
            {
                if record.deliveries.contains_key(id) {
                    timeline.clear();
                    delivered = false;
                    standing = None;
                }
                continue;
            }
            if record
                .addressed
                .as_deref()
                .is_some_and(|recipient| recipient != id)
            {
                continue;
            }
            if !record.accepted {
                // A failed or unfinished send forms a boundary. An independent
                // later delivery may start a fresh history, never revive the old one.
                timeline.clear();
                delivered = false;
                standing = None;
                continue;
            }
            if record.direct {
                let (seq, at, text) = record.source.resolve(store, id)?;
                if standing::stops_merge(&text)
                    && let Some(index) = standing.take()
                {
                    timeline.remove(index);
                }
                timeline.push(json!({"directSequence":seq,"at":at,"restrictionOnly":text}));
                continue;
            }
            let (seq, at, text) = record.source.resolve(store, &self.chat)?;
            if seq <= previous {
                return None;
            }
            previous = seq;
            let body = text.get(record.body_start..)?;
            if !addresses(body, Some(id)) && !mentioned(body).any(|target| target == id) {
                continue;
            }
            if record.project_merge {
                if record.direct
                    || record.assignment.is_some()
                    || record.addressed.is_some()
                    || record.body_start != 0
                    || !standing::project_merge(body)
                {
                    return None;
                }
                if let Some(index) = standing.take() {
                    timeline.remove(index);
                }
                standing = Some(timeline.len());
                timeline
                    .push(json!({"sequence":seq,"at":at,"scope":"projectMerge","userText":body}));
                continue;
            }
            if standing::stops_merge(body)
                && let Some(index) = standing.take()
            {
                timeline.remove(index);
            }
            if let Some(delivery) = record.deliveries.get(id) {
                let (received, _, _) = delivery.resolve(store, id)?;
                let entry =
                    json!({"sequence":seq,"at":at,"deliverySequence":received,"userText":body});
                delivered = true;
                timeline.push(entry);
            } else if delivered || standing::relevant_limit(body) {
                // Later project input may narrow or revoke earlier instructions even
                // before a relay arrives. It cannot give this thread new authority.
                timeline.push(json!({"sequence":seq,"at":at,"restrictionOnly":body}));
            }
        }
        if !delivered && standing.is_none() {
            return None;
        }
        // Never present a prior instruction as the current one when there
        // are newer user words still awaiting routing.
        let mut result = timeline.last()?.clone();
        result["project"] = json!(self.project);
        result["chat"] = json!(self.chat);
        result["recipient"] = json!(id);
        result["history"] = json!(timeline);
        result["scope"] = json!(
            "Read history in order. Only userText conveys user decisions. An entry scoped projectMerge covers future merges for assigned work within this project only, including new threads. It never covers publication, deployment, releases, check exceptions or card answers. Other decisions apply only to the exact task delivered to this thread. Apply later pauses, changes and revocations including restrictionOnly, which cannot grant anything. Preserve conditions, stricter policy and user-only cards. Recheck before acting. Routing and trust never imply consent."
        );
        Some(result.to_string())
    }
}
