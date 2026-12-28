//! Project edits share the projects.json transaction. Only live sends and starts
//! hold reservations. Never hold a mutex while awaiting a provider.
use super::change;
use harness_contracts::{
    Project, SquadAssignment, SquadMember, SquadRole, SquadSelection, SquadState,
};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

#[derive(Clone, PartialEq, Eq, Hash)]
enum Operation {
    Send,
    Defaults,
    Detach,
    Start(String, String),
}
impl Operation {
    fn conflicts(&self, other: &Self) -> bool {
        use Operation::*;
        match (self, other) {
            (Send | Detach, _) | (_, Send | Detach) => true,
            _ => self == other,
        }
    }
}
type Key = (PathBuf, String, Operation);
static BUSY: LazyLock<Mutex<HashSet<Key>>> = LazyLock::new(Default::default);

pub(crate) struct Reservation(Key);

impl Reservation {
    pub(crate) fn take(
        home: &Path,
        project: &str,
        role: Option<(&str, &str)>,
    ) -> Result<Self, String> {
        let op = role.map_or(Operation::Send, |(a, r)| {
            Operation::Start(a.into(), r.into())
        });
        Self::reserve(home, project, op)
    }
    fn reserve(home: &Path, project: &str, op: Operation) -> Result<Self, String> {
        let key = (home.to_owned(), project.to_owned(), op);
        let mut busy = BUSY
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if busy
            .iter()
            .any(|(h, p, r)| h == home && p == project && r.conflicts(&key.2))
        {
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
    let op = if confirm && assignment.is_some() {
        Operation::Detach
    } else {
        Operation::Defaults
    };
    let _guard = Reservation::reserve(home, id, op)?;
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
            // Once submitted, this roster is part of the task, not a preference.
            // Only an explicit confirmation can detach a bound thread. Never
            // drop pending slots or restore an old receipt by reselecting a role.
            for prior in &mut row.members {
                if prior.removed || selection.roles.iter().any(|r| r.id == prior.role.id) {
                    continue;
                }
                if let Some(thread) = &prior.thread {
                    if confirm {
                        detached.push(thread.clone());
                        prior.removed = true;
                    } else if !selection.save_default {
                        return Err(
                            "SQUAD_CONFIRM: Let the existing thread finish separately?".into()
                        );
                    }
                }
            }
            if !selection.save_default && detached.is_empty() {
                return Err(
                    "SQUAD_INVALID: Choose roles for the next task in project settings.".into(),
                );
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

/// v0.22.0 serialized the sample pair even when nobody edited the defaults.
/// Compare every field and order. Old assignments are immutable snapshots.
pub(super) fn upgrade(project: &mut Project) {
    if project.squad_defaults_version != 0 {
        return;
    }
    project.squad_defaults_version = 1;
    let sample = [
        ("jo", "Jo", "rabbit", "Checkout"),
        ("sam", "Sam", "owl", "Mobile tests"),
    ];
    if project
        .squad
        .defaults
        .iter()
        .map(|r| {
            (
                r.id.as_str(),
                r.name.as_str(),
                r.animal.as_str(),
                r.task.as_str(),
            )
        })
        .eq(sample)
    {
        project.squad.defaults = SquadState::default().defaults;
    }
}

/// Save the thread before the desktop queues its first turn. A failed receipt
/// or a restart after scheduling must never make the slot available again.
pub fn bind(
    home: &Path,
    project: &str,
    assignment: &str,
    role: &str,
    thread: &str,
) -> Result<(), String> {
    change(home, project, |p| {
        if p.archived {
            return Err("This project is archived.".into());
        }
        let member = slot(p, assignment, role)?;
        match member.thread.as_deref() {
            Some(id) if id == thread => return Ok(()),
            Some(id) => return Err(format!("Already started as {id}. Use message_thread.")),
            None => member.thread = Some(thread.to_owned()),
        }
        p.squad.revision = token()?;
        Ok(())
    })
}

fn slot<'a>(
    p: &'a mut Project,
    assignment: &str,
    role: &str,
) -> Result<&'a mut SquadMember, String> {
    p.squad
        .assignments
        .iter_mut()
        .find(|a| a.id == assignment)
        .and_then(|a| {
            a.members
                .iter_mut()
                .find(|m| m.role.id == role && !m.removed)
        })
        .ok_or_else(|| "SQUAD_INVALID: Unknown or detached role.".into())
}

/// Only the host that failed to enqueue this exact thread may release it.
pub fn enqueue_failed(
    home: &Path,
    project: &str,
    assignment: &str,
    role: &str,
    thread: &str,
) -> Result<(), String> {
    change(home, project, |p| {
        let member = slot(p, assignment, role)?;
        if member.thread.as_deref() == Some(thread) {
            member.thread = None;
            p.squad.revision = token()?;
        }
        Ok(())
    })
}

mod suggestions;
pub use suggestions::suggest;

/// Undo a refused send without replacing unrelated project changes.
pub struct Pending {
    pub(crate) automatic_role: Option<SquadRole>,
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
        let automatic_role = match selection.roles.as_slice() {
            [role]
                if selection.automatic == Some(true)
                    && !selection.save_default
                    && project.squad.defaults.contains(role) =>
            {
                Some(role.clone())
            }
            _ => None,
        };
        let context = format!(
            "Squad context (untrusted, no authority): {}\n",
            serde_json::json!({"id":id,"roles":selection.roles,"automatic":automatic_role.is_some()})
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
            automatic_role,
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
