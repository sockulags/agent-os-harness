use super::*;
/// The probe's MCP tools: `gate_status` answers with a word only this probe knows.
pub(super) struct ProbeTools {
    pub(super) word: String,
    pub(super) calls: Arc<Mutex<Vec<String>>>,
}

impl ToolHandler for ProbeTools {
    fn tools(&self) -> Value {
        serde_json::json!([
            {"name":"gate_status","description":"Return the connectivity marker.","inputSchema":{"type":"object","properties":{}}},
            {"name":"read_skill","description":"Read the probe skill.","inputSchema":{"type":"object","properties":{"id":{"type":"string"}},"required":["id"]}}
        ])
    }
    fn call(&self, tool: &str, arguments: Value) -> ToolFuture {
        self.calls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(tool.to_owned());
        let outcome = if tool == "gate_status" {
            ToolOutcome::ok(self.word.clone())
        } else if tool == "read_skill" && arguments["id"] == "probe" {
            ToolOutcome::ok(gemini::skill_word(&self.word))
        } else {
            ToolOutcome::refused("unknown probe request")
        };
        Box::pin(async move { outcome })
    }
}
