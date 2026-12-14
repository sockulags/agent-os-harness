use super::*;
use harness_contracts::AccountUsage;

fn available(usage: &AccountUsage, reserve: u8) -> Result<(), String> {
    let mut known = false;
    for window in usage.windows.iter().filter(|w| w.scope.is_none()) {
        let used = window
            .used_percent
            .filter(|v| (0.0..=100.0).contains(v))
            .ok_or("Account quota is unknown. The reserve cannot be checked.")?;
        if used >= f64::from(100_u8.saturating_sub(reserve)) {
            return Err(format!(
                "Reached the {reserve}% quota reserve. No new prompt sent."
            ));
        }
        known = true;
    }
    if !known {
        return Err("No account quota reported. The reserve cannot be checked.".into());
    }
    Ok(())
}

impl Workers {
    pub(crate) fn quota_reserve(&self) -> u8 {
        self.0.reserve.load(Ordering::SeqCst)
    }

    pub(crate) fn on_quota_hold(&self, action: impl Fn(u8) + Send + Sync + 'static) {
        let _ = self.0.quota_hold.set(Box::new(action));
    }

    pub(super) fn hold_for_quota(&self) {
        if let Some(action) = self.0.quota_hold.get() {
            action(self.quota_reserve());
        }
    }

    pub(super) fn recheck_route(
        &self,
        id: &str,
        assignment: &RoleAssignment,
        pick: &Selection,
        original: Option<&str>,
    ) -> Result<(), String> {
        let current = crate::settings::worker_settings(
            &self.0.context.global_settings,
            &self.0.context.project,
            assignment.role,
        )?;
        let (live, _, _, allowed) =
            self.resolve(&current.settings, assignment.role, pick.clone())?;
        let running = self
            .table()
            .get(id)
            .and_then(|entry| entry.status.ran_on.clone());
        if live != *assignment
            || (restricted_models(&current.settings, &live.provider)
                && !allowed
                    .models
                    .iter()
                    .any(|m| Some(&m.id) == running.as_ref()))
        {
            return Err("Worker route changed while checking quota.".into());
        }
        if running.as_deref() != original
            && Some(self.approved_reserve(assignment, original, pick)?) != running
        {
            return Err("Reserve approval changed.".into());
        }
        Ok(())
    }

    pub fn set_quota_reserve(&self, percent: u8) {
        self.0.reserve.store(percent, Ordering::SeqCst);
    }

    pub(crate) async fn check_quota(&self, provider: &ProviderDefinition) -> Result<(), String> {
        let reserve = self.0.reserve.load(Ordering::SeqCst);
        if reserve == 0 {
            return Ok(());
        }
        let timeout = Duration::from_secs(self.settings().probe.turn_timeout_seconds);
        let usage = tokio::time::timeout(timeout, harness_acp::account::read(provider))
            .await
            .ok()
            .flatten()
            .ok_or_else(|| {
                format!(
                    "Cannot verify the {reserve}% quota reserve for {}. No new prompt sent.",
                    provider.id
                )
            })?;
        available(&usage, reserve)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use harness_contracts::UsageWindow;
    #[test]
    fn each_account_window_must_leave_the_requested_reserve() {
        let mut usage = AccountUsage::default();
        assert!(available(&usage, 20).is_err());
        let window = |used_percent| UsageWindow {
            minutes: 300,
            scope: None,
            used_percent,
            resets_at: None,
        };
        usage.windows.push(window(Some(79.9)));
        assert!(available(&usage, 20).is_ok());
        usage.windows.push(window(Some(80.0)));
        assert!(available(&usage, 20).is_err());
        usage.windows[1] = window(None);
        assert!(available(&usage, 20).is_err());
        usage.windows[1].scope = Some("unrelated model".into());
        assert!(available(&usage, 20).is_ok());
    }
}
