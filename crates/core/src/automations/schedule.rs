//! Times are compared as the local clock shows them. A run set in the hour that daylight saving
//! skips starts when the clock has passed it, and the repeated hour starts nothing twice.

use harness_contracts::{ScheduleDraft, ScheduleRun, ScheduledThread};
use jiff::civil::{Date, DateTime, Time};
use jiff::{ToSpan, ZonedDateTime};

const DATE: &str = "%Y-%m-%d";

pub fn local_now() -> DateTime {
    ZonedDateTime::now().datetime()
}

fn time(schedule: &ScheduledThread) -> Option<Time> {
    Time::strptime("%H:%M", &schedule.time).ok()
}

fn handled(schedule: &ScheduledThread) -> Option<Date> {
    Date::strptime(DATE, &schedule.handled).ok()
}

fn runs_on(schedule: &ScheduledThread, day: Date) -> bool {
    schedule
        .days
        .contains(&(day.weekday().to_monday_one_offset() as u8))
}

/// A new, changed or re-enabled schedule waits for its next time, never one already passed.
fn start_from(schedule: &mut ScheduledThread, now: DateTime) {
    let passed = time(schedule).is_some_and(|time| now.time() >= time);
    let day = if passed {
        now.date()
    } else {
        now.date().saturating_sub(1.day())
    };
    skip_until(schedule, day);
}

/// Every run up to and including `day` counts as dealt with.
pub fn skip_until(schedule: &mut ScheduledThread, day: Date) {
    schedule.handled = day.strftime(DATE).to_string();
}

pub fn new_schedule(
    id: String,
    draft: ScheduleDraft,
    now: DateTime,
) -> Result<ScheduledThread, String> {
    let mut schedule = ScheduledThread {
        id,
        enabled: true,
        provider: String::new(),
        project: None,
        message: String::new(),
        choice: Default::default(),
        time: String::new(),
        days: Vec::new(),
        in_project: None,
        by_agent: false,
        handled: String::new(),
        last_run: None,
        next_at: None,
        waiting: None,
    };
    update(&mut schedule, draft, now)?;
    Ok(schedule)
}

pub fn update(
    schedule: &mut ScheduledThread,
    draft: ScheduleDraft,
    now: DateTime,
) -> Result<(), String> {
    let time =
        Time::strptime("%H:%M", draft.time.trim()).map_err(|_| "Choose a time.".to_owned())?;
    let mut days = draft.days;
    days.sort_unstable();
    days.dedup();
    if days.is_empty() || days.iter().any(|day| !(1..=7).contains(day)) {
        return Err("Choose at least one day.".into());
    }
    let message = draft.message.trim();
    if message.is_empty() {
        return Err("Say what the thread should do.".into());
    }
    if draft.in_project.is_none() && draft.provider.trim().is_empty() {
        return Err("Choose a provider.".into());
    }
    schedule.provider = draft.provider;
    schedule.project = draft.project.filter(|path| !path.trim().is_empty());
    schedule.message = message.to_owned();
    schedule.choice = draft.choice;
    schedule.time = time.strftime("%H:%M").to_string();
    schedule.days = days;
    schedule.in_project = draft.in_project;
    schedule.by_agent = false;
    start_from(schedule, now);
    Ok(())
}

pub fn enable(schedule: &mut ScheduledThread, enabled: bool, now: DateTime) {
    if enabled && !schedule.enabled {
        start_from(schedule, now);
    }
    schedule.enabled = enabled;
}

/// Whether today's run should start. One missed earlier today still counts.
pub fn due(schedule: &ScheduledThread, now: DateTime) -> bool {
    schedule.enabled
        && runs_on(schedule, now.date())
        && time(schedule).is_some_and(|time| now.time() >= time)
        && handled(schedule).is_some_and(|day| day < now.date())
}

pub fn due_now(schedules: &[ScheduledThread], now: DateTime) -> Vec<ScheduledThread> {
    schedules
        .iter()
        .filter(|schedule| due(schedule, now))
        .cloned()
        .collect()
}

/// Gives up runs from earlier days, so a week away starts one thread and not seven. True when
/// there was one, which the schedule then shows.
/// `waited` is what the run last waited for, when Harness was open that day.
pub fn missed(
    schedule: &mut ScheduledThread,
    now: DateTime,
    at: &str,
    waited: Option<&str>,
) -> bool {
    let Some(handled) = handled(schedule).filter(|_| schedule.enabled) else {
        return false;
    };
    let yesterday = now.date().saturating_sub(1.day());
    let Some(day) = (0_i64..7)
        .map(|back| yesterday.saturating_sub(back.days()))
        .take_while(|day| *day > handled)
        .find(|day| runs_on(schedule, *day))
    else {
        return false;
    };
    skip_until(schedule, yesterday);
    schedule.last_run = Some(ScheduleRun {
        at: at.to_owned(),
        thread: None,
        problem: Some(format!(
            "The run on {} did not start. {}",
            day.strftime(DATE),
            waited.map_or_else(
                || "Harness was closed before it could.".into(),
                |reason| format!("The reason then: {reason}")
            )
        )),
    });
    true
}

/// The next run as local `YYYY-MM-DDTHH:MM`. A run that is due shows its own time.
pub fn next_at(schedule: &ScheduledThread, now: DateTime) -> Option<String> {
    let handled = handled(schedule).filter(|_| schedule.enabled)?;
    let day = now
        .date()
        .series(1.day())
        .take(8)
        .find(|day| *day > handled && runs_on(schedule, *day))?;
    Some(format!("{}T{}", day.strftime(DATE), schedule.time))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> DateTime {
        DateTime::strptime("%Y-%m-%d %H:%M", text).unwrap()
    }

    fn draft(time: &str, days: &[u8]) -> ScheduleDraft {
        ScheduleDraft {
            id: None,
            provider: "claude".into(),
            project: None,
            message: " Check the build ".into(),
            choice: Default::default(),
            time: time.into(),
            days: days.to_vec(),
            in_project: None,
        }
    }

    // 2026-12-22 is a Tuesday.
    #[test]
    fn runs_once_on_its_days_and_never_for_a_time_already_passed() {
        let mut row =
            new_schedule("a".into(), draft("08:00", &[2, 3]), at("2026-12-22 09:00")).unwrap();
        assert_eq!(row.message, "Check the build");
        assert!(!due(&row, at("2026-12-22 09:01")));
        assert_eq!(
            next_at(&row, at("2026-12-22 09:01")).unwrap(),
            "2026-12-23T08:00"
        );
        assert!(!due(&row, at("2026-12-23 07:59")));
        assert!(due(&row, at("2026-12-23 08:00")));
        // The computer woke later the same day.
        assert!(due(&row, at("2026-12-23 14:30")));
        skip_until(&mut row, at("2026-12-23 14:30").date());
        assert!(!due(&row, at("2026-12-23 14:31")));
        assert!(!due(&row, at("2026-12-24 08:00")));
        assert_eq!(
            next_at(&row, at("2026-12-23 14:31")).unwrap(),
            "2026-12-29T08:00"
        );
    }

    #[test]
    fn a_schedule_made_before_its_time_runs_the_same_day() {
        let row = new_schedule("a".into(), draft("08:00", &[2]), at("2026-12-22 07:00")).unwrap();
        assert!(due(&row, at("2026-12-22 08:00")));
    }

    #[test]
    fn a_week_away_gives_one_note_and_no_backlog() {
        let mut row = new_schedule(
            "a".into(),
            draft("08:00", &[1, 2, 3, 4, 5]),
            at("2026-12-14 07:00"),
        )
        .unwrap();
        let back = at("2026-12-22 07:30");
        assert!(missed(&mut row, back, "now", None));
        assert!(
            row.last_run
                .as_ref()
                .unwrap()
                .problem
                .as_ref()
                .unwrap()
                .contains("2026-12-21")
        );
        assert!(!missed(&mut row, back, "now", None));
        assert!(!due(&row, back));
        assert!(due(&row, at("2026-12-22 08:00")));
    }

    #[test]
    fn turning_it_on_again_does_not_start_or_report_what_it_slept_through() {
        let mut row =
            new_schedule("a".into(), draft("08:00", &[1, 2]), at("2026-12-14 07:00")).unwrap();
        enable(&mut row, false, at("2026-12-14 07:01"));
        assert!(!due(&row, at("2026-12-14 08:00")));
        assert_eq!(next_at(&row, at("2026-12-14 08:00")), None);
        enable(&mut row, true, at("2026-12-22 09:00"));
        assert!(!due(&row, at("2026-12-22 09:00")));
        assert!(!missed(&mut row, at("2026-12-22 09:00"), "now", None));
    }

    #[test]
    fn refuses_incomplete_drafts() {
        let now = at("2026-12-22 09:00");
        for bad in [
            draft("25:00", &[1]),
            draft("08:00", &[]),
            draft("08:00", &[8]),
        ] {
            assert!(new_schedule("a".into(), bad, now).is_err());
        }
        let mut empty = draft("08:00", &[1]);
        empty.message = "  ".into();
        assert!(new_schedule("a".into(), empty, now).is_err());
    }
}
