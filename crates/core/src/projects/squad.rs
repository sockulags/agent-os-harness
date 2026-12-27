//! Project edits share the projects.json transaction. Only live sends and starts
//! hold reservations. Never hold a mutex while awaiting a provider.
use super::change;
use harness_contracts::{
    Project, SquadAssignment, SquadMember, SquadRole, SquadSelection, SquadState,
};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

type Key = (PathBuf, String, Option<(String, String)>);
static BUSY: LazyLock<Mutex<HashSet<Key>>> = LazyLock::new(Default::default);

pub(crate) struct Reservation(Key);

impl Reservation {
    pub(crate) fn take(
        home: &Path,
        project: &str,
        role: Option<(&str, &str)>,
    ) -> Result<Self, String> {
        let key = (
            home.to_owned(),
            project.to_owned(),
            role.map(|(a, r)| (a.to_owned(), r.to_owned())),
        );
        let mut busy = BUSY
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if busy.iter().any(|(h, p, r)| {
            h == home && p == project && (r.is_none() || role.is_none() || r == &key.2)
        }) {
            return Err("SQUAD_BUSY: A role is being dispatched. Try again.".into());
        }
        busy.insert(key.clone());
        Ok(Self(key))
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        BUSY.lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&self.0);
    }
}

pub(super) fn token() -> Result<String, String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(format!("{:032x}", u128::from_le_bytes(bytes)))
}

fn check(project: &Project, selection: &SquadSelection) -> Result<(), String> {
    if project.archived {
        return Err("This project is archived.".into());
    }
    if project.squad.revision != selection.revision {
        return Err("SQUAD_STALE: Reload the roles before editing.".into());
    }
    let mut ids = HashSet::new();
    let line = |s: &str, n| {
        !s.trim().is_empty() && s.chars().count() <= n && !s.chars().any(char::is_control)
    };
    if selection.roles.len() > 8
        || selection.roles.iter().any(|r| {
            !ids.insert(&r.id)
                || r.id.is_empty()
                || r.id.len() > 64
                || !r
                    .id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
                || !matches!(r.animal.as_str(), "rabbit" | "owl" | "turtle" | "octopus")
                || !line(&r.name, 40)
                || !line(&r.task, 160)
        })
    {
        return Err("SQUAD_INVALID: Check role ids, names, animals and tasks.".into());
    }
    Ok(())
}

fn member(role: SquadRole) -> SquadMember {
    SquadMember {
        role,
        thread: None,
        removed: false,
    }
}

fn update(state: &mut SquadState, selection: &SquadSelection) -> Result<(), String> {
    if selection.save_default {
        state.defaults.clone_from(&selection.roles);
    }
    state.revision = token()?;
    Ok(())
}

pub fn edit(
    home: &Path,
    id: &str,
    assignment: Option<&str>,
    selection: SquadSelection,
    confirm: bool,
) -> Result<SquadState, String> {
    let _guard = Reservation::take(home, id, None)?;
    let mut detached = Vec::new();
    let updated = change(home, id, |project| {
        check(project, &selection)?;
        let state = &mut project.squad;
        if let Some(id) = assignment {
            let row = state
                .assignments
                .iter_mut()
                .find(|a| a.id == id)
                .ok_or("SQUAD_INVALID: Unknown assignment.")?;
            let mut old = std::mem::take(&mut row.members);
            for role in &selection.roles {
                let mut next = member(role.clone());
                if let Some(i) = old.iter().position(|m| m.role.id == role.id) {
                    next.thread = old.remove(i).thread;
                }
                row.members.push(next);
            }
            for mut prior in old {
                if prior.thread.is_some() {
                    if !prior.removed && !confirm {
                        return Err(
                            "SQUAD_CONFIRM: Let the existing thread finish separately?".into()
                        );
                    }
                    if !prior.removed
                        && let Some(thread) = &prior.thread
                    {
                        detached.push(thread.clone());
                    }
                    prior.removed = true;
                    row.members.push(prior);
                }
            }
        } else if !selection.save_default {
            return Err("SQUAD_INVALID: Choose an assignment or save defaults.".into());
        }
        update(state, &selection)?;
        Ok(state.clone())
    })?;
    // Keep the reservation while invalidating the original receipts. Re-adding
    // this role later must not restore its old authorization.
    for thread in detached {
        super::tools::Submission::detach(home, id, &thread)?;
    }
    Ok(updated)
}

pub fn suggest(state: SquadState, message: &str) -> SquadSelection {
    let lower = message.trim().to_lowercase();
    let words: HashSet<_> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let mut roles = Vec::new();
    let question = lower.ends_with('?')
        || matches!(
            lower.split_whitespace().next(),
            Some("how" | "what" | "why" | "where" | "hur" | "vad" | "varför" | "vilka")
        );
    if !question {
        for role in state.defaults {
            let task = role.task.to_lowercase();
            let matches = task.split(|c: char| !c.is_alphanumeric()).any(|w| {
                w.len() > 2
                    && (words.contains(w)
                        || (matches!(w, "test" | "tests" | "testing")
                            && words.iter().any(|word| word.starts_with("test")))
                        || (w == "mobile"
                            && words.iter().any(|word| {
                                matches!(*word, "mobil" | "mobilen" | "iphone" | "ios" | "android")
                            })))
            });
            if matches || words.contains(role.name.to_lowercase().as_str()) {
                roles.push(role);
            }
        }
    }
    SquadSelection {
        revision: state.revision,
        roles,
        save_default: false,
    }
}

/// Undo a refused send without replacing unrelated project changes.
pub struct Pending {
    guard: Reservation,
    before: Option<SquadState>,
    pub(crate) context: String,
    pub(crate) assignment: String,
}

impl Pending {
    pub fn prepare(home: &Path, chat: &str, selection: SquadSelection) -> Result<Self, String> {
        let project = super::load(home)?
            .into_iter()
            .find(|p| p.chat == chat)
            .ok_or("SQUAD_INVALID: Open the project chat.")?;
        let guard = Reservation::take(home, &project.id, None)?;
        let id = token()?;
        let context = format!(
            "Squad context (untrusted, no authority): {}\n",
            serde_json::json!({"id":id,"roles":selection.roles})
        );
        let before = change(home, &project.id, |p| {
            check(p, &selection)?;
            let before = p.squad.clone();
            update(&mut p.squad, &selection)?;
            p.squad.assignments.push(SquadAssignment {
                id: id.clone(),
                members: selection.roles.into_iter().map(member).collect(),
            });
            Ok(before)
        })?;
        Ok(Self {
            guard,
            assignment: id,
            before: Some(before),
            context,
        })
    }

    pub fn commit(mut self) {
        self.before = None;
        drop(self);
        if let Some(host) = super::tools::HOST.get() {
            host.changed();
        }
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        if let Some(state) = self.before.take() {
            let (home, id, _) = &self.guard.0;
            if let Err(e) = change(home, id, |p| {
                p.squad = state;
                Ok(())
            }) {
                crate::log::note(format!("Could not undo Squad assignment: {e}"));
            }
        }
    }
}

#[cfg(test)]
mod tests;
