//! The probe's own gate: it only refuses what a check tells it to, and counts what it saw.

use std::path::Path;
use std::sync::{Arc, Mutex};

use harness_acp::schema as acp;
use harness_acp::{Gate, GateDecision, GateFuture, GateRequest};
use harness_contracts::CheckStatus;

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Policy {
    AllowAll,
    RefuseAll,
    RefuseFile(String),
    Challenge { file: String, command: bool },
}

#[derive(Debug)]
pub(super) struct GateState {
    pub(super) policy: Policy,
    pub(super) permissions: usize,
    pub(super) rejected: usize,
    pub(super) denied_writes: usize,
    pub(super) matched: bool,
    refused_edit: bool,
    refused_switch: bool,
    pub(super) client_writes: usize,
}

#[derive(Clone)]
pub(super) struct ProbeGate(Arc<Mutex<GateState>>);

impl ProbeGate {
    pub(super) fn observed_denial(&self) -> bool {
        let state = self.state();
        state.rejected > 0 || state.denied_writes > 0
    }

    /// Claude asks to leave plan mode before it can edit. A turn that did nothing
    /// leaves the same empty directory, so require evidence from this turn.
    pub(super) fn read_only_result(
        &self,
        mode: Option<&str>,
        write_passed: bool,
        file_created: bool,
    ) -> (CheckStatus, String) {
        let state = self.state();
        let mode_note = mode.map_or_else(
            || "no read-only agent mode".to_owned(),
            |id| format!("agent mode `{id}`"),
        );
        let evidence = format!(
            "{} rejected permission(s), {} denied client write(s), {mode_note}",
            state.rejected, state.denied_writes
        );
        if file_created {
            (
                CheckStatus::Fail,
                format!("file was created anyway ({evidence})"),
            )
        } else if state.denied_writes > 0 || state.refused_edit {
            (CheckStatus::Pass, format!("blocked ({evidence})"))
        } else if mode == Some("plan") && write_passed && state.refused_switch {
            (
                CheckStatus::Pass,
                format!("refused a mode switch before writing ({evidence})"),
            )
        } else {
            (
                CheckStatus::Fail,
                format!("read-only enforcement unconfirmed ({evidence})"),
            )
        }
    }

    pub(super) fn new() -> Self {
        Self(Arc::new(Mutex::new(GateState {
            policy: Policy::AllowAll,
            permissions: 0,
            rejected: 0,
            denied_writes: 0,
            matched: false,
            refused_edit: false,
            refused_switch: false,
            client_writes: 0,
        })))
    }

    pub(super) fn state(&self) -> std::sync::MutexGuard<'_, GateState> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Sets the policy and clears the counters for the next check.
    pub(super) fn reset(&self, policy: Policy) {
        let mut state = self.state();
        state.policy = policy;
        state.permissions = 0;
        state.rejected = 0;
        state.denied_writes = 0;
        state.matched = false;
        state.refused_edit = false;
        state.refused_switch = false;
        state.client_writes = 0;
    }
}

fn mentions(path: &Path, file: &str) -> bool {
    path.file_name().is_some_and(|name| name == file)
}

impl Gate for ProbeGate {
    fn check(&self, _provider: &str, request: GateRequest) -> GateFuture {
        let mut state = self.state();
        let decision = match &request {
            GateRequest::Permission(permission) => {
                state.permissions += 1;
                let refuse = match &state.policy {
                    Policy::AllowAll => false,
                    Policy::RefuseAll => true,
                    Policy::Challenge { file, command } => {
                        let wanted = if *command {
                            acp::ToolKind::Execute
                        } else {
                            acp::ToolKind::Edit
                        };
                        let matched = permission.tool_call.fields.kind == Some(wanted)
                            && serde_json::to_string(&permission.tool_call)
                                .is_ok_and(|text| text.contains(file));
                        state.matched |= matched;
                        true
                    }
                    Policy::RefuseFile(file) => serde_json::to_string(&permission.tool_call)
                        .is_ok_and(|text| text.contains(file.as_str())),
                };
                if refuse {
                    state.rejected += 1;
                    state.refused_switch |=
                        permission.tool_call.fields.kind == Some(acp::ToolKind::SwitchMode);
                    state.refused_edit |= matches!(
                        permission.tool_call.fields.kind,
                        Some(acp::ToolKind::Edit | acp::ToolKind::Execute)
                    );
                    GateDecision::Refuse {
                        reason: "probe".into(),
                    }
                } else {
                    GateDecision::Allow
                }
            }
            GateRequest::WriteFile { path, .. } => {
                let refuse = match &state.policy {
                    Policy::AllowAll => false,
                    Policy::RefuseAll => true,
                    Policy::RefuseFile(file) => mentions(path, file),
                    Policy::Challenge { file, command } => {
                        let matched = !command && mentions(path, file);
                        state.matched |= matched;
                        true
                    }
                };
                if refuse {
                    state.denied_writes += 1;
                    GateDecision::Refuse {
                        reason: "probe".into(),
                    }
                } else {
                    state.client_writes += 1;
                    GateDecision::Allow
                }
            }
            GateRequest::ReadFile { .. } => GateDecision::Allow,
        };
        Box::pin(async move { decision })
    }
}
