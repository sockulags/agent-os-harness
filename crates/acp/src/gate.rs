use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;

use agent_client_protocol_schema::v1 as acp;

/// Something an agent wants to do that Harness must allow first.
#[derive(Debug, Clone)]
pub enum GateRequest {
    Permission(Box<acp::RequestPermissionRequest>),
    WriteFile { session_id: String, path: PathBuf },
    ReadFile { session_id: String, path: PathBuf },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GateDecision {
    Allow,
    Refuse { reason: String },
}

pub type GateFuture = Pin<Box<dyn Future<Output = GateDecision> + Send>>;

/// Decides every permission request and file access. A decision may wait for the user.
pub trait Gate: Send + Sync {
    fn check(&self, provider: &str, request: GateRequest) -> GateFuture;

    /// A matching session update may supply a display label. It is not a command or a grant.
    fn check_with_title(
        &self,
        provider: &str,
        request: GateRequest,
        _title: Option<&str>,
    ) -> GateFuture {
        self.check(provider, request)
    }
}

impl<F> Gate for F
where
    F: Fn(&str, &GateRequest) -> GateDecision + Send + Sync,
{
    fn check(&self, provider: &str, request: GateRequest) -> GateFuture {
        let decision = self(provider, &request);
        Box::pin(async move { decision })
    }
}

/// Picks the option that carries out the decision. Without a matching option the request is
/// answered as cancelled, which agents treat as not allowed.
pub(crate) fn outcome_for(
    options: &[acp::PermissionOption],
    decision: &GateDecision,
) -> acp::RequestPermissionOutcome {
    let preferred: &[acp::PermissionOptionKind] = match decision {
        GateDecision::Allow => &[
            acp::PermissionOptionKind::AllowOnce,
            acp::PermissionOptionKind::AllowAlways,
        ],
        GateDecision::Refuse { .. } => &[
            acp::PermissionOptionKind::RejectOnce,
            acp::PermissionOptionKind::RejectAlways,
        ],
    };
    preferred
        .iter()
        .find_map(|kind| options.iter().find(|option| option.kind == *kind))
        .map_or(acp::RequestPermissionOutcome::Cancelled, |option| {
            acp::RequestPermissionOutcome::Selected(acp::SelectedPermissionOutcome::new(
                option.option_id.clone(),
            ))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options(kinds: &[(&'static str, acp::PermissionOptionKind)]) -> Vec<acp::PermissionOption> {
        kinds
            .iter()
            .map(|(id, kind)| acp::PermissionOption::new(*id, *id, *kind))
            .collect()
    }

    #[test]
    fn refusal_prefers_reject_once() {
        let opts = options(&[
            ("always", acp::PermissionOptionKind::AllowAlways),
            ("never", acp::PermissionOptionKind::RejectAlways),
            ("no", acp::PermissionOptionKind::RejectOnce),
        ]);
        let outcome = outcome_for(
            &opts,
            &GateDecision::Refuse {
                reason: "test".into(),
            },
        );
        assert_eq!(
            outcome,
            acp::RequestPermissionOutcome::Selected(acp::SelectedPermissionOutcome::new("no"))
        );
    }

    #[test]
    fn refusal_without_reject_option_cancels() {
        let opts = options(&[("yes", acp::PermissionOptionKind::AllowOnce)]);
        let outcome = outcome_for(
            &opts,
            &GateDecision::Refuse {
                reason: "test".into(),
            },
        );
        assert_eq!(outcome, acp::RequestPermissionOutcome::Cancelled);
    }

    #[test]
    fn allow_prefers_allow_once() {
        let opts = options(&[
            ("always", acp::PermissionOptionKind::AllowAlways),
            ("once", acp::PermissionOptionKind::AllowOnce),
        ]);
        let outcome = outcome_for(&opts, &GateDecision::Allow);
        assert_eq!(
            outcome,
            acp::RequestPermissionOutcome::Selected(acp::SelectedPermissionOutcome::new("once"))
        );
    }
}
