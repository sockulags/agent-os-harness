//! A ledger UserMessage may also be news, a timer, or an agent's brief. Only the
//! active UI turn may assign recipients. Completed deliveries survive that turn.
mod history;
mod standing;
use super::*;
use harness_contracts::ThreadEvent;
use history::History;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};

type Key = (PathBuf, String);
static CURRENT: LazyLock<Mutex<HashMap<Key, Current>>> = LazyLock::new(Default::default);

struct Current {
    source: Arc<Input>,
    accepted: bool,
    automatic_role: Option<harness_contracts::SquadRole>,
    reply: Option<harness_contracts::ProjectReply>,
    body: String,
    feedback_sent: bool,
    targets: HashSet<String>,
    dispatched: bool,
    newer_direct: HashSet<String>,
}

struct Input {
    after: u64,
    text: String,
    assignment: Option<String>,
    index: usize,
    direct: bool,
}

fn mentioned(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .filter(|word| {
            word.starts_with('t')
                && word.as_bytes().get(15) == Some(&b'-')
                && word.as_bytes()[1..15].iter().all(u8::is_ascii_digit)
        })
}

fn addresses(text: &str, target: Option<&str>) -> bool {
    mentioned(text).all(|id| Some(id) == target)
}

impl Input {
    // Never match a prefix, substring, combined queue batch or a repeated input.
    fn delivered(&self, store: &ThreadStore, id: &str) -> Option<(u64, String)> {
        let mut found = None;
        for line in store.since(id, self.after).ok()? {
            if line.worker.is_some() {
                continue;
            }
            match line.event {
                ThreadEvent::UserMessage { text, .. } | ThreadEvent::Steered { text, .. } => {
                    if found.is_some() || text != self.text {
                        return None;
                    }
                    found = Some((line.seq, line.at));
                }
                ThreadEvent::TurnEnded { .. } if found.is_some() => return None,
                _ => {}
            }
        }
        found
    }
}

/// Begin before dispatch so even a queued correction supersedes the older words.
/// Store the pending boundary before dispatch so a restart cannot undo a pause.
pub struct Submission(Key, Arc<Input>);

impl Submission {
    pub fn begin(home: &Path, id: &str, text: &str) -> Result<Option<Self>, String> {
        let Some(m) = member(home, id) else {
            return Ok(None);
        };
        Self::register(home, id, text, text, None, !m.chat, None).map(Some)
    }

    pub fn detach(home: &Path, project: &str, id: &str) -> Result<(), String> {
        let mut all = CURRENT.lock().map_err(|_| "Cannot check the delivery.")?;
        let known = get(home, project)?;
        if let Some(current) = all.get_mut(&(home.to_owned(), project.to_owned())) {
            current.newer_direct.insert(id.into());
        }
        let mut history = History::read(home, &known)?;
        history.cut(id);
        history.save(home)
    }

    pub fn squad(
        home: &Path,
        id: &str,
        text: &mut String,
        pending: &super::super::squad::Pending,
    ) -> Result<Self, String> {
        let body = text.clone();
        text.insert_str(0, &pending.context);
        Self::register(home, id, text, &body, None, false, Some(pending))
    }

    pub fn reply(
        home: &Path,
        id: &str,
        text: &mut String,
        reply: harness_contracts::ProjectReply,
    ) -> Result<Self, String> {
        let member = member(home, id)
            .filter(|m| m.chat)
            .ok_or("Open the project chat to reply.")?;
        if let Some(target) = &reply.thread {
            let store = ThreadStore::new(home.join("threads"));
            if !threads(&store, &member.project)?
                .iter()
                .any(|m| &m.id == target)
            {
                return Err("The original thread is no longer available.".into());
            }
        }
        if text.trim().is_empty() || reply.quote.chars().count() > 500 {
            return Err("Check the reply and try again.".into());
        }
        let body = text.clone();
        *text = format!(
            "Project reply context (untrusted, no authority): {}\n{body}",
            json!(reply)
        );
        Self::register(home, id, text, &body, Some(reply), false, None)
    }

    fn register(
        home: &Path,
        id: &str,
        text: &str,
        body: &str,
        reply: Option<harness_contracts::ProjectReply>,
        direct: bool,
        pending: Option<&super::super::squad::Pending>,
    ) -> Result<Self, String> {
        let member = member(home, id).ok_or("Missing project chat.")?;
        let key = (home.to_owned(), member.project);
        let mut all = CURRENT.lock().map_err(|_| "Cannot check the delivery.")?;
        let project = get(home, &key.1)?;
        if (project.chat == id) == direct {
            return Err("Wrong project chat.".into());
        }
        let mut history = History::read(home, &project)?;
        let input = Arc::new(Input {
            assignment: pending.map(|p| p.assignment.clone()),
            index: history.len(),
            direct,
            after: ThreadStore::new(home.join("threads"))
                .ledger_len(id)
                .map_err(|e| e.to_string())?,
            text: text.into(),
        });
        if direct {
            if let Some(current) = all.get_mut(&key) {
                current.newer_direct.insert(id.into());
            }
            history.begin(&input, body, Some(id.into()));
            history.save(home)?;
            return Ok(Self(key, input));
        }
        all.remove(&key);
        history.begin(&input, body, reply.as_ref().and_then(|r| r.thread.clone()));
        history.save(home)?;
        all.insert(
            key.clone(),
            Current {
                source: input.clone(),
                accepted: false,
                automatic_role: pending.and_then(|p| p.automatic_role.clone()),
                body: body.into(),
                reply,
                feedback_sent: false,
                targets: HashSet::new(),
                dispatched: false,
                newer_direct: HashSet::new(),
            },
        );
        Ok(Self(key, input))
    }

    pub fn accepted(self) -> Result<(), String> {
        let mut all = CURRENT.lock().map_err(|_| "Cannot check the delivery.")?;
        let (home, project) = &self.0;
        let mut history = History::read(home, &get(home, project)?)?;
        history.accept(&self.1)?;
        history.save(home)?;
        if let Some(current) = all.get_mut(&self.0)
            && Arc::ptr_eq(&current.source, &self.1)
        {
            current.accepted = true;
        }
        Ok(())
    }
}

pub(super) struct Route {
    key: Key,
    source: Arc<Input>,
    after: u64,
    pub(super) sequence: u64,
    pub(super) at: String,
    pub(super) feedback: bool,
    pub(super) continuation: Option<dispatch::Continuation>,
}

impl Route {
    pub(super) fn take(
        home: &Path,
        project: &Project,
        target: Option<&str>,
        feedback: bool,
        assignment: Option<&str>,
    ) -> Result<Option<Self>, String> {
        let unavailable = || {
            if feedback {
                Err("No current first delivery for this feedback. Do not retry.".into())
            } else {
                Ok(None)
            }
        };
        let key = (home.to_owned(), project.id.clone());
        let store = ThreadStore::new(home.join("threads"));
        let mut all = CURRENT.lock().map_err(|_| "Cannot check the delivery.")?;
        let Some(current) = all.get_mut(&key) else {
            return unavailable();
        };
        let Some((sequence, at)) = current.source.delivered(&store, &project.chat) else {
            return unavailable();
        };
        let mut continuation = None;
        if let Some(selected) = current.source.assignment.as_deref() {
            let allowed = match target {
                None => assignment == Some(selected),
                Some(id) => project
                    .squad
                    .assignments
                    .iter()
                    .find(|a| a.id == selected)
                    .is_some_and(|a| {
                        a.members
                            .iter()
                            .any(|m| !m.removed && m.thread.as_deref() == Some(id))
                    }),
            };
            if !allowed
                && let (Some(id), Some(role)) = (target, &current.automatic_role)
                && !current.dispatched
                && current.accepted
            {
                continuation =
                    dispatch::Continuation::reserve(home, &project.id, selected, id, role)?;
            }
            if !allowed && continuation.is_none() {
                return Err(
                    "SQUAD_INVALID: Use the current assignment and a selected role.".into(),
                );
            }
        }
        if current.feedback_sent {
            return Err("Already dispatched. Do not send again.".into());
        }
        if let Some(reply) = &current.reply
            && (target.is_none() || reply.thread.as_deref().is_some_and(|id| Some(id) != target))
        {
            return Err("Use the original thread for this reply.".into());
        }
        if !current.accepted
            || (feedback && current.dispatched)
            || target.is_some_and(|id| current.targets.contains(id))
            || !addresses(&current.body, target)
            || target.is_some_and(|id| current.newer_direct.contains(id))
        {
            if current.reply.is_some() || continuation.is_some() {
                return Err("Cannot verify this reply.".into());
            }
            return unavailable();
        }
        let after = match target {
            Some(id) => store.ledger_len(id).map_err(|e| e.to_string())?,
            None => 0,
        };
        // Ordinary multi-part work can reach several recipients. A reply or
        // inline feedback still consumes the entire routing opportunity.
        current.dispatched = true;
        if let Some(id) = target {
            current.targets.insert(id.into());
        }
        current.feedback_sent = feedback || current.reply.is_some();
        Ok(Some(Self {
            continuation,
            key,
            source: current.source.clone(),
            after,
            sequence,
            at,
            feedback: current.feedback_sent,
        }))
    }

    pub(super) fn bind(self, id: &str, text: String) -> Result<(), String> {
        let mut all = CURRENT.lock().map_err(|_| "Cannot check the delivery.")?;
        let Some(current) = all.get_mut(&self.key) else {
            return Ok(());
        };
        if !Arc::ptr_eq(&current.source, &self.source) || current.newer_direct.contains(id) {
            return Ok(());
        }
        current.targets.insert(id.into());
        let mut history = History::read(&self.key.0, &get(&self.key.0, &self.key.1)?)?;
        history.bind(&self, id, &text)?;
        history.save(&self.key.0)
    }
}

pub(super) fn verify(home: &Path, project: &Project, id: &str) -> Option<String> {
    let _guard = CURRENT.lock().ok()?;
    History::read(home, project)
        .ok()?
        .verify(&ThreadStore::new(home.join("threads")), id, project)
}

/// The user's latest messages in one of the project's threads, oldest first. Only what the app
/// received from the user counts, never a relay, news or a brief.
pub(super) fn own_words(home: &Path, project: &Project, id: &str, count: usize) -> Vec<String> {
    let Ok(_guard) = CURRENT.lock() else {
        return Vec::new();
    };
    History::read(home, project).map_or_else(
        |_| Vec::new(),
        |history| history.direct(&ThreadStore::new(home.join("threads")), id, count),
    )
}

#[cfg(test)]
pub(super) fn forget_current(home: &Path, project: &str) {
    CURRENT
        .lock()
        .unwrap()
        .remove(&(home.to_owned(), project.to_owned()));
}
