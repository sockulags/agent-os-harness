use super::*;

/// The `threads` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsSettings {
    /// Maximum number of threads doing work at once, with at least one slot.
    #[serde(default = "default_parallel_threads")]
    pub max_parallel: u32,
    /// Git checkout workers for isolated threads. Zero selects the available cores.
    #[serde(default = "default_checkout_workers")]
    pub checkout_workers: u32,
    /// Optional Git worker count per checkout while multiple folder starts overlap.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub concurrent_checkout_workers: Option<u32>,
    /// Global opt-in. Selecting a busy repository may run Git checkout hooks before sending.
    #[serde(default)]
    pub prepare_checkout: bool,
    /// Batch size for loading older conversation entries. The first batch may be smaller to fit the viewport.
    #[serde(default = "default_history_page_size")]
    pub history_page_size: u32,
    /// The trust level the new-thread page preselects.
    #[serde(default)]
    pub default_trust: Trust,
    /// Hours before the sidebar folds an idle conversation into Earlier.
    #[serde(default = "default_fold_done_after_hours")]
    #[ts(type = "number")]
    pub fold_done_after_hours: u64,
    /// Spec 69: the fewest milliseconds between two refreshes of the words the agent is writing.
    #[serde(default = "default_live_refresh_ms")]
    #[ts(type = "number")]
    pub live_refresh_ms: u64,
    /// Spec 69: a Windows notification when a thread waits for the user or finishes while the
    /// window is not in front.
    #[serde(default = "default_true")]
    pub notify: bool,
    /// Spec 70: a question with at most this many options can be answered from its
    /// notification, one button per option.
    #[serde(default = "default_notify_buttons")]
    pub notify_buttons: u32,
    /// Spec 70: messages, newest last, a new main agent reads when it takes over a thread.
    #[serde(default = "default_handover_messages")]
    pub handover_messages: u32,
    /// Spec 71: a running thread with no new step for this many minutes shows that it seems
    /// stuck, with Nudge and Stop. 0 turns it off.
    #[serde(default = "default_stall_minutes")]
    #[ts(type = "number")]
    pub stall_minutes: u64,
    #[serde(default = "default_failure_warning_count")]
    pub failure_warning_count: u32,
    /// Spec 73: characters of the thread a new main agent reads first (hand-over, Compact or a
    /// fresh session); `handoverMessages` still caps how many messages that is.
    #[serde(default = "default_handover_chars")]
    #[ts(type = "number")]
    pub handover_chars: u64,
    /// Spec 73: what Send does while a turn runs; Ctrl+Enter does the other.
    #[serde(default)]
    pub follow_up: FollowUp,
    /// Spec 73: when the user sends and the main agent's context is at least this full, in percent,
    /// it first goes on in a fresh session. 0 turns it off.
    #[serde(default = "default_fresh_at_percent")]
    pub fresh_at_percent: u32,
    /// Turns Harness may start in a project's chat before the user writes there again.
    #[serde(default = "default_project_turns")]
    pub project_turns: u32,
    /// Minutes away from a project's chat before it sums up what happened.
    #[serde(default = "default_away_minutes")]
    pub away_minutes: u32,
}

/// Spec 73: a message the user sends while a turn runs.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum FollowUp {
    /// It goes into the running turn, when the agent can take it; otherwise it waits.
    #[default]
    Steer,
    /// It waits and goes as the next turn.
    Queue,
}

impl FollowUp {
    pub const ALL: [FollowUp; 2] = [FollowUp::Steer, FollowUp::Queue];
}

fn default_away_minutes() -> u32 {
    30
}

fn default_project_turns() -> u32 {
    20
}

fn default_handover_chars() -> u64 {
    24_000
}

fn default_fresh_at_percent() -> u32 {
    85
}

fn default_failure_warning_count() -> u32 {
    3
}

fn default_stall_minutes() -> u64 {
    10
}

fn default_live_refresh_ms() -> u64 {
    120
}

fn default_notify_buttons() -> u32 {
    3
}

fn default_handover_messages() -> u32 {
    30
}

fn default_fold_done_after_hours() -> u64 {
    24
}

pub(super) fn default_history_page_size() -> u32 {
    12
}

fn default_parallel_threads() -> u32 {
    3
}

fn default_checkout_workers() -> u32 {
    if cfg!(windows) { 12 } else { 0 }
}

impl Default for ThreadsSettings {
    fn default() -> Self {
        Self {
            max_parallel: default_parallel_threads(),
            checkout_workers: default_checkout_workers(),
            concurrent_checkout_workers: None,
            prepare_checkout: false,
            history_page_size: default_history_page_size(),
            default_trust: Trust::default(),
            fold_done_after_hours: default_fold_done_after_hours(),
            live_refresh_ms: default_live_refresh_ms(),
            notify: true,
            notify_buttons: default_notify_buttons(),
            handover_messages: default_handover_messages(),
            stall_minutes: default_stall_minutes(),
            failure_warning_count: default_failure_warning_count(),
            handover_chars: default_handover_chars(),
            follow_up: FollowUp::default(),
            fresh_at_percent: default_fresh_at_percent(),
            project_turns: default_project_turns(),
            away_minutes: default_away_minutes(),
        }
    }
}

#[test]
fn checkout_defaults_are_platform_specific_and_explicit_values_win() {
    let parse = |text| {
        serde_json::from_str::<ThreadsSettings>(text)
            .unwrap()
            .checkout_workers
    };
    let expected = if cfg!(windows) { 12 } else { 0 };
    assert_eq!(ThreadsSettings::default().checkout_workers, expected);
    assert_eq!(parse("{}"), expected);
    assert_eq!(parse(r#"{"checkoutWorkers":0}"#), 0);
    assert_eq!(parse(r#"{"checkoutWorkers":7}"#), 7);
}

#[test]
fn concurrent_worker_override_is_optional_and_round_trips() {
    let old = serde_json::from_str::<ThreadsSettings>(r#"{"checkoutWorkers":7}"#).unwrap();
    assert_eq!(old.concurrent_checkout_workers, None);
    assert!(
        serde_json::to_value(old)
            .unwrap()
            .get("concurrentCheckoutWorkers")
            .is_none()
    );
    for workers in [0, 1, 4] {
        let config = serde_json::json!({"checkoutWorkers":7, "concurrentCheckoutWorkers":workers});
        let settings: ThreadsSettings = serde_json::from_value(config).unwrap();
        assert_eq!(settings.checkout_workers, 7);
        assert_eq!(settings.concurrent_checkout_workers, Some(workers));
        assert_eq!(
            serde_json::to_value(settings).unwrap()["concurrentCheckoutWorkers"],
            workers
        );
    }
}
