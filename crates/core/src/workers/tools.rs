use super::*;
use crate::run_gate::CardRequest;

/// A worker's MCP tools.
pub(super) struct WorkerTools {
    pub(super) skills: crate::skills::tools::SkillTools,
    pub(super) work_skill: PathBuf,
    pub(super) record: Tagged,
    /// None when the user turned worker questions off.
    pub(super) asker: Option<Arc<dyn Asker>>,
    /// Who asks, as the card says it.
    pub(super) label: String,
}

const WORKER_LATE_ANSWER: &str = "The user has not answered yet and may answer later. Do not choose for them. Go on with the work that does not depend on the answer, then say in your report what you left undone and that the user has the question. The answer goes to the main agent.";

impl ToolHandler for WorkerTools {
    fn call(&self, tool: &str, arguments: Value) -> ToolFuture {
        if self.work_skill.as_os_str().is_empty()
            && let Some(result) = self.skills.call(tool, &arguments)
        {
            return Box::pin(async move { result });
        }
        let outcome = match tool {
            "read_playbook" => {
                let path = arguments["path"].as_str().unwrap_or_default();
                match mcp::read_playbook(&self.work_skill, path) {
                    Ok(text) => ToolOutcome::ok(text),
                    Err(reason) => ToolOutcome::refused(reason),
                }
            }
            "ask_user" => match &self.asker {
                Some(asker) => match CardRequest::asked(&arguments, Some(&self.label)) {
                    Ok(card) => {
                        // ask_card publishes before returning the receiver. A dropped receiver
                        // routes the eventual answer to the coordinator as a follow-up.
                        drop(asker.ask_card(card));
                        ToolOutcome::ok(WORKER_LATE_ANSWER)
                    }
                    Err(reason) => ToolOutcome::refused(reason),
                },
                None => {
                    (self.record)(gate_event(
                        "worker-question",
                        arguments["question"]
                            .as_str()
                            .or_else(|| arguments["questions"][0]["question"].as_str())
                            .unwrap_or_default(),
                        Decision::Refused,
                        NO_QUESTIONS,
                    ));
                    ToolOutcome::refused(NO_QUESTIONS)
                }
            },
            other => ToolOutcome::refused(format!("no tool named `{other}`")),
        };
        (self.record)(ThreadEvent::ToolUse {
            tool: tool.to_owned(),
            arguments: arguments.to_string(),
            result: outcome.text.clone(),
        });
        Box::pin(async move { outcome })
    }

    fn allows(&self, name: &str) -> bool {
        self.skills.allows(
            name,
            mcp::worker_tools(),
            self.work_skill.as_os_str().is_empty(),
        )
    }
    fn tools(&self) -> Value {
        if self.work_skill.as_os_str().is_empty() {
            self.skills.describe(mcp::worker_tools())
        } else {
            mcp::worker_tools()
        }
    }
}
