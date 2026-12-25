use super::*;
use harness_contracts::{Approval, ApprovalAction, ApprovalReason};

pub(super) fn subject(command: String, title: Option<String>) -> String {
    if !command.trim().is_empty() {
        return command;
    }
    title
        .and_then(|text| {
            text.lines()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "an unnamed tool (provider supplied no command)".into())
}

/// The command a shell tool call runs, from its raw input or else its title.
pub(crate) fn command_of(fields: &acp::ToolCallUpdateFields) -> String {
    let raw = fields.raw_input.as_ref().map(|input| {
        let command = input.get("command").or_else(|| input.get("cmd"));
        match command {
            Some(Value::String(text)) => text.clone(),
            Some(Value::Array(parts)) => parts
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(" "),
            _ => String::new(),
        }
    });
    raw.filter(|text| !text.is_empty())
        .or_else(|| fields.title.clone())
        .unwrap_or_default()
}

/// Whether a title names one of Harness's own MCP tools, as Claude, Codex or Gemini write it.
/// Harness checks those itself when they are called.
fn own_tool(title: &str) -> bool {
    let title = title.trim();
    let name = ["mcp__harness__", "harness: ", "harness.", "harness/"]
        .iter()
        .find_map(|prefix| title.strip_prefix(prefix))
        .or_else(|| title.strip_suffix(" (harness MCP Server)"));
    name.is_some_and(|name| {
        !name.is_empty() && name.chars().all(|c| c.is_ascii_lowercase() || c == '_')
    })
}

impl HubInner {
    /// A tool Harness has no rule for: a web fetch, another MCP server's tool or a kind the
    /// provider left out. Ask me promises a question before it.
    async fn other_tool(self: Arc<Self>, subject: String) -> GateDecision {
        let trust = {
            let gate = self.lock();
            if gate.state.user_paused == Some(true) {
                return GateDecision::Refuse {
                    reason: "The user paused this thread.".into(),
                };
            }
            gate.trust()
        };
        if trust != Trust::Ask {
            return GateDecision::Allow;
        }
        let approval = Approval {
            action: ApprovalAction::Tool,
            subject: subject.clone(),
            effects: Vec::new(),
            why: ApprovalReason::AskMe,
            purpose: None,
            overwrites: None,
        };
        self.confirm(subject, approval).await
    }
}

impl Gate for RunHub {
    fn check(&self, provider: &str, request: GateRequest) -> GateFuture {
        self.check_with_title(provider, request, None)
    }

    fn check_with_title(
        &self,
        _provider: &str,
        request: GateRequest,
        display_title: Option<&str>,
    ) -> GateFuture {
        if closing(&self.0.lock().state) {
            return Box::pin(async {
                GateDecision::Refuse {
                    reason: "The user stopped this work.".into(),
                }
            });
        }
        let hub = Arc::clone(&self.0);
        match request {
            GateRequest::ReadFile { .. } => Box::pin(async { GateDecision::Allow }),
            GateRequest::WriteFile { path, session_id } => {
                let subject = format!("write {}", path.display());
                if hub.lock().take_grant(&session_id, &path) {
                    let decision = hub.change(&[path], &subject);
                    return Box::pin(async move { decision });
                }
                hub.change_with_trust(&[path], subject)
            }
            GateRequest::Permission(request) => {
                let fields = &request.tool_call.fields;
                let title = fields.title.clone().unwrap_or_default();
                match fields.kind {
                    Some(acp::ToolKind::Edit | acp::ToolKind::Delete | acp::ToolKind::Move) => {
                        let paths: Vec<PathBuf> = fields
                            .locations
                            .iter()
                            .flatten()
                            .map(|location| location.path.clone())
                            .collect();
                        let session = request.session_id.to_string();
                        let asks = hub.lock().trust() == Trust::Ask;
                        let decision = hub.clone().change_with_trust(&paths, title.clone());
                        Box::pin(async move {
                            let decision = decision.await;
                            if asks && decision == GateDecision::Allow {
                                hub.lock().grant(&session, &paths, &title);
                            }
                            decision
                        })
                    }
                    Some(acp::ToolKind::Execute) => {
                        let command = command_of(fields);
                        let purpose = approval::purpose(fields);
                        Box::pin(hub.command(command, display_title.map(str::to_owned), purpose))
                    }
                    // Looking and thinking change nothing. Anything else, named or not, may.
                    Some(acp::ToolKind::Read | acp::ToolKind::Search | acp::ToolKind::Think) => {
                        Box::pin(async { GateDecision::Allow })
                    }
                    _ if own_tool(&title) => Box::pin(async { GateDecision::Allow }),
                    _ => {
                        let name = display_title.map_or(title, str::to_owned);
                        Box::pin(hub.other_tool(subject(String::new(), Some(name))))
                    }
                }
            }
        }
    }
}
