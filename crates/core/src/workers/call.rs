//! The MCP calls of the main agent that work on workers.
use super::*;

impl Workers {
    /// The MCP calls of the main agent that work on workers.
    pub async fn call(&self, tool: &str, arguments: &Value) -> Option<ToolOutcome> {
        self.call_at(tool, arguments, 0).await
    }

    pub(crate) async fn call_at(
        &self,
        tool: &str,
        arguments: &Value,
        revision: u64,
    ) -> Option<ToolOutcome> {
        let outcome = match tool {
            "delegate" => self.delegate_for_lead(arguments, revision),
            "wait_workers" => self.wait_for_lead(arguments).await,
            "accept_worker" => {
                let id = arguments["id"].as_str().unwrap_or_default();
                match self.accept(id) {
                    Ok(files) if files.is_empty() => {
                        ToolOutcome::ok(format!("{id} changed no file"))
                    }
                    Ok(files) => ToolOutcome::ok(format!(
                        "applied {id}'s changes to the project: {}. Read the diff and run the check yourself.",
                        files.join(", ")
                    )),
                    Err(reason) => ToolOutcome::refused(reason),
                }
            }
            "stop_worker" => {
                let id = arguments["id"].as_str().unwrap_or_default();
                match self.stop(id) {
                    Ok(()) => ToolOutcome::ok(format!("{id} is stopping")),
                    Err(reason) => ToolOutcome::refused(reason),
                }
            }
            _ => return None,
        };
        Some(outcome)
    }
}
