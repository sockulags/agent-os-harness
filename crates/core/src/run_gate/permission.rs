use super::*;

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
            GateRequest::WriteFile { path, .. } => {
                let subject = format!("write {}", path.display());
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
                        hub.change_with_trust(&paths, title)
                    }
                    Some(acp::ToolKind::Execute) => {
                        let command = command_of(fields);
                        Box::pin(hub.command(command, display_title.map(str::to_owned)))
                    }
                    _ => Box::pin(async { GateDecision::Allow }),
                }
            }
        }
    }
}
