//! The last account usage read per provider, kept in memory so a page can show it at once.

use super::{AccountUsage, Timestamp};
use harness_contracts::{ProviderDefinition, ProviderUsage};
use std::collections::BTreeMap;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

static LAST: Mutex<BTreeMap<String, ProviderUsage>> = Mutex::new(BTreeMap::new());

/// Whether Harness knows how to ask this provider's account for usage.
pub(super) fn reports(provider: &str) -> bool {
    matches!(provider, "claude" | "codex")
}

/// Keeps a read. A failed read keeps the last good figures and says why the new one failed.
pub(super) fn keep(provider: &str, usage: Option<&AccountUsage>) {
    let mut last = LAST.lock().unwrap_or_else(PoisonError::into_inner);
    record(&mut last, provider, usage);
}

fn record(
    last: &mut BTreeMap<String, ProviderUsage>,
    provider: &str,
    usage: Option<&AccountUsage>,
) {
    let problem = if !reports(provider) {
        "This provider does not report account usage."
    } else {
        "The provider did not answer the usage request."
    };
    let entry = last
        .entry(provider.to_owned())
        .or_insert_with(|| ProviderUsage {
            provider: provider.to_owned(),
            supported: reports(provider),
            account: None,
            problem: None,
            read_at: 0,
        });
    entry.read_at = Timestamp::now().as_second();
    match usage {
        Some(usage) => {
            entry.account = Some(usage.clone());
            entry.problem = None;
        }
        None => entry.problem = Some(problem.to_owned()),
    }
}

/// Every provider read so far, without starting a read.
pub fn cached() -> Vec<ProviderUsage> {
    LAST.lock()
        .unwrap_or_else(PoisonError::into_inner)
        .values()
        .cloned()
        .collect()
}

/// Reads one provider's account usage now, waiting at most `limit`, and returns what is kept.
pub async fn refresh(provider: &ProviderDefinition, limit: Duration) -> ProviderUsage {
    let answered = reports(&provider.id)
        && tokio::time::timeout(limit, super::read(provider))
            .await
            .is_ok();
    if !answered {
        keep(&provider.id, None);
    }
    LAST.lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(&provider.id)
        .cloned()
        .expect("kept above")
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::UsageWindow;

    #[test]
    fn a_failed_read_keeps_the_last_figures_and_says_why() {
        let usage = AccountUsage {
            plan: Some("max".into()),
            checked_at: 10,
            windows: vec![UsageWindow {
                scope: None,
                minutes: 300,
                used_percent: Some(42.0),
                resets_at: None,
            }],
            ..Default::default()
        };
        let mut last = BTreeMap::new();
        record(&mut last, "claude", Some(&usage));
        record(&mut last, "claude", None);
        let kept = &last["claude"];
        assert_eq!(kept.account, Some(usage));
        assert!(kept.supported);
        assert_eq!(
            kept.problem.as_deref(),
            Some("The provider did not answer the usage request.")
        );
        assert!(kept.read_at > 0);
    }

    #[tokio::test]
    async fn a_provider_without_usage_says_so_without_starting_a_process() {
        let gemini = ProviderDefinition {
            id: "gemini".into(),
            command: "agy-that-does-not-exist".into(),
            args: Vec::new(),
            env: Default::default(),
            login_hint: None,
        };
        let kept = refresh(&gemini, Duration::from_secs(1)).await;
        assert!(kept.account.is_none() && !kept.supported);
        assert_eq!(
            kept.problem.as_deref(),
            Some("This provider does not report account usage.")
        );
    }
}
