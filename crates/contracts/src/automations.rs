use super::*;

/// Work that starts without the user: threads on a schedule, and pull requests that wake a
/// thread. Kept in `automations.json` in the Harness home.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Automations {
    #[serde(default)]
    pub schedules: Vec<ScheduledThread>,
    #[serde(default)]
    pub watches: Vec<PullWatch>,
}

/// What the user fills in for a schedule. No id makes a new one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleDraft {
    pub id: Option<String>,
    pub provider: String,
    pub project: Option<String>,
    pub message: String,
    pub choice: ThreadChoice,
    /// Local time as `HH:MM`.
    pub time: String,
    /// Weekdays from Monday, 1, to Sunday, 7.
    pub days: Vec<u8>,
    /// The project whose chat gets the message, instead of a new thread.
    #[serde(default)]
    pub in_project: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledThread {
    pub id: String,
    pub enabled: bool,
    pub provider: String,
    pub project: Option<String>,
    pub message: String,
    pub choice: ThreadChoice,
    pub time: String,
    pub days: Vec<u8>,
    /// The project whose chat gets the message. Its chat decides folder, agent and trust.
    #[serde(default)]
    pub in_project: Option<String>,
    /// Whether the project's agent made it. A change by the user makes it the user's own.
    #[serde(default)]
    pub by_agent: bool,
    /// The local date, `YYYY-MM-DD`, up to which every run was started or given up.
    pub handled: String,
    pub last_run: Option<ScheduleRun>,
    /// Local date and time of the next run. Worked out on reading, never stored.
    #[serde(default)]
    pub next_at: Option<String>,
    /// Why a run that is due has not started yet. Never stored either.
    #[serde(default)]
    pub waiting: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRun {
    pub at: String,
    pub thread: Option<String>,
    pub problem: Option<String>,
}

/// A pull request that wakes one thread on failed checks, new comments and, when the thread left
/// itself a task for it, passed checks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PullWatch {
    pub repository: String,
    pub number: u32,
    pub title: String,
    pub thread: String,
    /// Comments from before this moment never wake the thread.
    pub since: String,
    /// The last revision whose failed checks the thread was told about.
    #[serde(default)]
    pub failed_head: Option<String>,
    /// Wakes for failed checks since they last passed or someone commented.
    #[serde(default)]
    pub attempts: u32,
    /// What the thread wants to do once every check has passed. It is told once.
    #[serde(default)]
    pub when_checks_pass: Option<String>,
    /// The revision that had only passed checks at the last look.
    #[serde(default)]
    pub green_head: Option<String>,
    /// Comments already passed on or left out.
    #[serde(default)]
    pub seen: Vec<String>,
    #[serde(default)]
    pub last_wake: Option<String>,
    #[serde(default)]
    pub problem: Option<String>,
}
