use super::*;

/// The `threads` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(default, rename_all = "camelCase")]
pub struct ThreadsSettings {
    /// Maximum number of threads doing work at once, with at least one slot.
    pub max_parallel: u32,
    /// Git checkout workers for isolated threads. Zero selects the available cores.
    pub checkout_workers: u32,
    /// Optional Git worker count per checkout while multiple folder starts overlap.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub concurrent_checkout_workers: Option<u32>,
    /// Global opt-in. Selecting a busy repository may run Git checkout hooks before sending.
    pub prepare_checkout: bool,
    /// Batch size for loading older conversation entries. The first batch may be smaller to fit the viewport.
    pub history_page_size: u32,
    /// The trust level the new-thread page preselects.
    pub default_trust: Trust,
    /// Hours before the sidebar folds an idle conversation into Earlier.
    #[ts(type = "number")]
    pub fold_done_after_hours: u64,
    /// Spec 69: the fewest milliseconds between two refreshes of the words the agent is writing.
    #[ts(type = "number")]
    pub live_refresh_ms: u64,
    /// Spec 69: a Windows notification when a thread waits for the user or finishes while the
    /// window is not in front.
    pub notify: bool,
    /// Spec 70: a question with at most this many options can be answered from its
    /// notification, one button per option.
    pub notify_buttons: u32,
    /// Spec 70: messages, newest last, a new main agent reads when it takes over a thread.
    pub handover_messages: u32,
    /// Spec 71: a running thread with no new step for this many minutes shows that it seems
    /// stuck, with Nudge and Stop. 0 turns it off.
    #[ts(type = "number")]
    pub stall_minutes: u64,
    pub failure_warning_count: u32,
    /// Spec 73: characters of the thread a new main agent reads first (hand-over, Compact or a
    /// fresh session); `handoverMessages` still caps how many messages that is.
    #[ts(type = "number")]
    pub handover_chars: u64,
    /// Spec 73: what Send does while a turn runs; Ctrl+Enter does the other.
    pub follow_up: FollowUp,
    /// Spec 73: when the user sends and the main agent's context is at least this full, in percent,
    /// it first goes on in a fresh session. 0 turns it off.
    pub fresh_at_percent: u32,
    /// Turns Harness may start in a project's chat before the user writes there again.
    pub project_turns: u32,
    /// Minutes away from a project's chat before it sums up what happened.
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

pub(super) fn default_history_page_size() -> u32 {
    12
}

impl Default for ThreadsSettings {
    fn default() -> Self {
        Self {
            max_parallel: 3,
            checkout_workers: if cfg!(windows) { 12 } else { 0 },
            concurrent_checkout_workers: None,
            prepare_checkout: false,
            history_page_size: default_history_page_size(),
            default_trust: Trust::default(),
            fold_done_after_hours: 24,
            live_refresh_ms: 120,
            notify: true,
            notify_buttons: 3,
            handover_messages: 30,
            stall_minutes: 10,
            failure_warning_count: 3,
            handover_chars: 24_000,
            follow_up: FollowUp::default(),
            fresh_at_percent: 85,
            project_turns: 20,
            away_minutes: 30,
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
