//! Schedules in a backup. They arrive switched off, whatever they were before.

use harness_contracts::{Automations, ImportNames, ScheduleDraft, ScheduledThread, Trust};

use super::conversations::{local, lower};
use super::names::plain_id;
use crate::automations::{local_now, new_schedule};

fn draft(row: &ScheduledThread) -> ScheduleDraft {
    ScheduleDraft {
        id: None,
        provider: row.provider.clone(),
        project: row.project.clone(),
        message: row.message.clone(),
        choice: row.choice.clone(),
        time: row.time.clone(),
        days: row.days.clone(),
        in_project: row.in_project.clone(),
    }
}

/// The backup's schedules after the same checks a new one gets. Watched pull requests wake
/// threads by themselves, so they are not part of a backup.
pub(super) fn read(bytes: &[u8]) -> Result<Vec<ScheduledThread>, String> {
    let all: Automations = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
    all.schedules
        .into_iter()
        .map(|old| {
            if !plain_id(&old.id) {
                return Err("a schedule has an invalid number".to_owned());
            }
            let mut row = new_schedule(old.id.clone(), draft(&old), local_now())?;
            row.enabled = false;
            row.last_run = old.last_run;
            row.by_agent = old.by_agent;
            row.project = row.project.and_then(local);
            Ok(row)
        })
        .collect()
}

pub(super) fn compare(here: &Automations, incoming: &[ScheduledThread]) -> ImportNames {
    let mut names = ImportNames::default();
    for row in incoming {
        let name = row.message.lines().next().unwrap_or_default().to_owned();
        match here.schedules.iter().find(|own| own.id == row.id) {
            None => names.new.push(name),
            Some(own) if draft(own) != draft(row) => names.different.push(name),
            Some(_) => {}
        }
    }
    names
}

/// Adds the missing schedules and, with `replace`, takes the backup's version of those that
/// differ. All of them are off and ask as much as a new conversation here does.
pub(super) fn merge(
    here: &mut Automations,
    incoming: &[ScheduledThread],
    replace: bool,
    trust: Trust,
) {
    for row in incoming {
        let mut row = row.clone();
        let own = here.schedules.iter_mut().find(|own| own.id == row.id);
        let differs = own.as_ref().is_some_and(|own| draft(own) != draft(&row));
        row.choice.trust = lower(row.choice.trust, trust);
        match own {
            None => here.schedules.push(row),
            Some(own) if replace && differs => *own = row,
            Some(_) => {}
        }
    }
}
