//! Schedules a project's agent makes for its own chat.

use harness_contracts::{ScheduleDraft, ScheduledThread};
use jiff::civil::DateTime;
use serde_json::{Value, json};

use crate::automations;

/// Each run is a turn nobody asked for just then, so an agent cannot pile them up.
const MOST: usize = 20;
pub const OPENING: &str = "A schedule in this project. Its agent wrote this earlier, not the user.";

/// What an agent wants done. Without `id` it is a new schedule. What is missing stays as it was.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Change {
    pub id: Option<String>,
    pub message: Option<String>,
    pub time: Option<String>,
    pub days: Option<Vec<u8>>,
    pub on: Option<bool>,
    pub remove: bool,
}

pub(super) fn schemas() -> [Value; 2] {
    let id = json!({"type": "string", "description": "The schedule's id from project_overview."});
    [
        json!({
            "name": "write_project_schedule",
            "description": "Have a message written in this chat at a set time on chosen weekdays, for work that comes back, such as a look at the open pull requests every morning. You then do what it says. Give `schedule` to change one, with only what changes. Change one the user made only when the user asks. Runs only while Harness is open.",
            "inputSchema": {"type": "object", "properties": {
                "schedule": id,
                "message": {"type": "string", "description": "What to do then, complete enough to act on without this conversation."},
                "time": {"type": "string", "description": "HH:MM on the user's clock."},
                "days": {"type": "array", "items": {"type": "integer", "minimum": 1, "maximum": 7}, "description": "Weekdays from Monday, 1, to Sunday, 7."},
                "on": {"type": "boolean", "description": "False turns it off and keeps it."},
            }},
        }),
        json!({
            "name": "remove_project_schedule",
            "description": "Remove one of the project's schedules that is no longer needed. Remove one the user made only when the user asks.",
            "inputSchema": {"type": "object", "properties": {"schedule": id}, "required": ["schedule"]},
        }),
    ]
}

pub(super) fn asked(tool: &str, arguments: &Value) -> Result<Change, String> {
    let text = |key: &str| arguments[key].as_str().map(str::to_owned);
    let days = match &arguments["days"] {
        Value::Null => None,
        days => Some(
            serde_json::from_value(days.clone())
                .map_err(|_| "`days` is a list of numbers from 1, Monday, to 7, Sunday.")?,
        ),
    };
    let change = Change {
        id: text("schedule"),
        message: text("message"),
        time: text("time"),
        days,
        on: arguments["on"].as_bool(),
        remove: tool == "remove_project_schedule",
    };
    if change.remove && change.id.is_none() {
        return Err("`schedule` is missing.".into());
    }
    Ok(change)
}

/// Carries out the change among all schedules. Only the project's own can be touched.
pub fn apply(
    all: &mut Vec<ScheduledThread>,
    project: &str,
    change: Change,
    fresh_id: String,
    now: DateTime,
) -> Result<ScheduledThread, String> {
    let ours = |row: &ScheduledThread| row.in_project.as_deref() == Some(project);
    let Some(id) = &change.id else {
        if all.iter().filter(|row| ours(row)).count() >= MOST {
            return Err(format!(
                "The project has {MOST} schedules already. Change or remove one first."
            ));
        }
        let missing = |what: &str| format!("`{what}` is missing.");
        let draft = ScheduleDraft {
            id: None,
            provider: String::new(),
            project: None,
            message: change.message.ok_or_else(|| missing("message"))?,
            choice: Default::default(),
            time: change.time.ok_or_else(|| missing("time"))?,
            days: change.days.ok_or_else(|| missing("days"))?,
            in_project: Some(project.to_owned()),
        };
        let mut row = automations::new_schedule(fresh_id, draft, now)?;
        row.by_agent = true;
        row.enabled = change.on.unwrap_or(true);
        all.push(row.clone());
        return Ok(row);
    };
    let index = all
        .iter()
        .position(|row| ours(row) && row.id == *id)
        .ok_or_else(|| format!("The project has no schedule {id}. See project_overview."))?;
    if change.remove {
        return Ok(all.remove(index));
    }
    let row = &mut all[index];
    if change.message.is_some() || change.time.is_some() || change.days.is_some() {
        // Words the agent did not touch are still the user's.
        let by_agent = row.by_agent || change.message.is_some();
        let draft = ScheduleDraft {
            id: None,
            provider: row.provider.clone(),
            project: row.project.clone(),
            message: change.message.unwrap_or_else(|| row.message.clone()),
            choice: row.choice.clone(),
            time: change.time.unwrap_or_else(|| row.time.clone()),
            days: change.days.unwrap_or_else(|| row.days.clone()),
            in_project: row.in_project.clone(),
        };
        automations::update(row, draft, now)?;
        row.by_agent = by_agent;
    }
    if let Some(on) = change.on {
        automations::enable(row, on, now);
    }
    Ok(row.clone())
}

/// What the chat gets when the schedule runs.
pub fn words(schedule: &ScheduledThread) -> String {
    if schedule.by_agent {
        format!(
            "{OPENING} It grants no permissions.\n\n{}",
            schedule.message
        )
    } else {
        schedule.message.clone()
    }
}

pub(super) fn line(row: &ScheduledThread) -> String {
    const DAYS: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let days: Vec<_> = row
        .days
        .iter()
        .filter_map(|day| DAYS.get(usize::from(*day).checked_sub(1)?).copied())
        .collect();
    format!(
        "{} \"{}\" at {} on {}, {}, made by {}",
        row.id,
        row.message,
        row.time,
        days.join(" "),
        if row.enabled { "on" } else { "off" },
        if row.by_agent { "you" } else { "the user" },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> DateTime {
        DateTime::strptime("%Y-%m-%d %H:%M", "2026-12-22 09:00").unwrap()
    }

    fn new(message: &str) -> Change {
        Change {
            message: Some(message.into()),
            time: Some("08:00".into()),
            days: Some(vec![1, 2]),
            ..Change::default()
        }
    }

    #[test]
    fn an_agent_keeps_its_own_projects_schedules_and_no_others() {
        let mut all = Vec::new();
        let made = apply(&mut all, "p1", new("Look"), "a".into(), now()).unwrap();
        assert!(made.by_agent && made.enabled);
        assert!(words(&made).starts_with(OPENING) && words(&made).ends_with("Look"));
        let change = |remove| Change {
            id: Some("a".into()),
            time: Some("09:30".into()),
            remove,
            ..Change::default()
        };
        assert!(apply(&mut all, "p2", change(false), "b".into(), now()).is_err());
        assert!(apply(&mut all, "p2", change(true), "b".into(), now()).is_err());
        let changed = apply(&mut all, "p1", change(false), "b".into(), now()).unwrap();
        assert_eq!(
            (changed.time.as_str(), changed.message.as_str()),
            ("09:30", "Look")
        );
        apply(&mut all, "p1", change(true), "b".into(), now()).unwrap();
        assert!(all.is_empty());
    }

    #[test]
    fn words_the_user_wrote_stay_the_users_until_the_agent_changes_them() {
        let mut all = Vec::new();
        apply(&mut all, "p1", new("Mine"), "a".into(), now()).unwrap();
        all[0].by_agent = false;
        let id = Some("a".to_owned());
        let off = Change {
            id: id.clone(),
            time: Some("10:00".into()),
            on: Some(false),
            ..Change::default()
        };
        let row = apply(&mut all, "p1", off, String::new(), now()).unwrap();
        assert!(!row.enabled && !row.by_agent);
        assert_eq!(words(&row), "Mine");
        let other = Change {
            id,
            message: Some("Other".into()),
            ..Change::default()
        };
        let row = apply(&mut all, "p1", other, String::new(), now()).unwrap();
        assert!(row.by_agent);
    }

    #[test]
    fn a_new_one_needs_all_its_parts_and_there_is_a_limit() {
        let mut all = Vec::new();
        let half = Change {
            days: None,
            ..new("x")
        };
        assert!(apply(&mut all, "p1", half, "a".into(), now()).is_err());
        for number in 0..MOST {
            apply(&mut all, "p1", new("x"), number.to_string(), now()).unwrap();
        }
        assert!(apply(&mut all, "p1", new("x"), "z".into(), now()).is_err());
        assert!(apply(&mut all, "p2", new("x"), "z".into(), now()).is_ok());
    }
}
