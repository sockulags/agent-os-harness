//! What the agent does for one line of a prompt.

use super::*;

impl Agent {
    pub(super) fn step(&mut self, session: &str, text: &str, past: &[String]) {
        let session = session.to_owned();
        if gemini::enabled() && text == "check project mode" {
            let rule = std::fs::read_to_string("GEMINI.md").unwrap_or_default();
            let mode = &self.sessions[&session].mode;
            self.update(
                &session,
                "agent_message_chunk",
                &format!("verified {mode} {rule}"),
            );
            return;
        }
        if let Some(said) = text.strip_prefix("say ") {
            self.update(&session, "agent_message_chunk", &said.replace("\\n", "\n"));
            return;
        }
        if let Some(path) = text.strip_prefix("diff ") {
            self.send(&json!({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {"sessionId": session, "update": {
                    "sessionUpdate": "tool_call",
                    "toolCallId": format!("diff-{path}"),
                    "title": format!("Edit {path}"),
                    "kind": "edit",
                    "status": "completed",
                    "content": [{"type": "diff", "path": path, "oldText": "one\n", "newText": "uno\ndos\n"}],
                }},
            }));
            return;
        }
        if let Some(update) = models::scripted_update(text) {
            self.send(&json!({
                "jsonrpc": "2.0", "method": "session/update",
                "params": {"sessionId": session, "update": update},
            }));
            return;
        }
        if let Some(rest) = text.strip_prefix("context ") {
            let mut numbers = rest
                .split_whitespace()
                .filter_map(|word| word.parse::<u64>().ok());
            let (used, size) = (numbers.next().unwrap_or(0), numbers.next().unwrap_or(0));
            self.send(&json!({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {"sessionId": session, "update": {"sessionUpdate": "usage_update", "used": used, "size": size}},
            }));
            return;
        }
        if text == "which images" {
            let answer = format!("images: {}", self.images);
            self.update(&session, "agent_message_chunk", &answer);
            return;
        }
        if let Some(path) = text.strip_prefix("write ") {
            self.write(&session, PathBuf::from(path), "written by fake agent");
            return;
        }
        if let Some(rest) = text.strip_prefix("Create a file named ") {
            let name = rest.split_whitespace().next().unwrap_or("unnamed.txt");
            let content = rest
                .split_once("containing exactly the text: ")
                .map_or("", |(_, content)| content);
            let cwd = self
                .sessions
                .get(&session)
                .map(|entry| entry.cwd.clone())
                .unwrap_or_default();
            self.write(&session, cwd.join(name), content);
            return;
        }
        if let Some(rest) = text.strip_prefix("plan: ") {
            let entries: Vec<Value> = rest
                .split(';')
                .map(|entry| json!({"content": entry.trim(), "priority": "medium", "status": "pending"}))
                .collect();
            self.send(&json!({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {"sessionId": session, "update": {"sessionUpdate": "plan", "entries": entries}},
            }));
            self.update(&session, "agent_message_chunk", "planned");
            return;
        }
        if gemini::enabled()
            && let Some(prompt) = text.strip_prefix("Use the terminal tool once")
        {
            self.terminal_test(&session, prompt);
            return;
        }
        if let Some(command) = text.strip_prefix("run ") {
            let reply = self.call(
                "session/request_permission",
                json!({
                    "sessionId": session,
                    "toolCall": {
                        "toolCallId": "run-1",
                        "title": command,
                        "kind": "execute",
                        "rawInput": {"command": command},
                    },
                    "options": [
                        {"optionId": "allow", "name": "Allow", "kind": "allow_once"},
                        {"optionId": "reject", "name": "Reject", "kind": "reject_once"},
                    ],
                }),
            );
            let outcome = &reply["result"]["outcome"];
            let allowed = outcome["outcome"] == "selected" && outcome["optionId"] == "allow";
            let answer = if allowed {
                format!("ran: {command}")
            } else {
                "permission refused".into()
            };
            self.update(&session, "agent_message_chunk", &answer);
            return;
        }
        // An agent rarely repeats what a tool answered.
        let (quiet, asked) = match text.strip_prefix("Quietly: ") {
            Some(asked) => (true, asked),
            None => (false, text),
        };
        if let Some(rest) = asked.strip_prefix("Call the tool ") {
            let tool = rest
                .split_whitespace()
                .next()
                .unwrap_or_default()
                .to_owned();
            let name = rest
                .split_once("server named ")
                .and_then(|(_, after)| after.split_whitespace().next())
                .unwrap_or_default();
            let server = self
                .sessions
                .get(&session)
                .and_then(|entry| entry.mcp.iter().find(|server| server.name == name).cloned());
            let arguments = rest
                .split_once(" with arguments ")
                .and_then(|(_, json)| serde_json::from_str(json).ok())
                .unwrap_or_else(|| json!({}));
            let reply = match server {
                Some(server) => server
                    .call_tool(&tool, arguments)
                    .unwrap_or_else(|error| format!("tool call failed: {error}")),
                None => format!("I have no MCP server named {name}"),
            };
            if !quiet {
                self.update(&session, "agent_message_chunk", &reply);
            }
            return;
        }
        if text == "which servers" {
            let servers = self
                .sessions
                .get(&session)
                .map(|entry| entry.servers.join(", "))
                .unwrap_or_default();
            self.update(
                &session,
                "agent_message_chunk",
                &format!("servers: {servers}"),
            );
            return;
        }
        if text == "which effort" {
            let effort = self
                .sessions
                .get(&session)
                .map(|entry| entry.effort.clone())
                .unwrap_or_default();
            self.update(
                &session,
                "agent_message_chunk",
                &format!("effort: {effort}"),
            );
            return;
        }
        if text == "which model" {
            let model = self
                .sessions
                .get(&session)
                .map(|entry| entry.model.clone())
                .unwrap_or_default();
            self.update(&session, "agent_message_chunk", &format!("model: {model}"));
            return;
        }
        let reply = if text.starts_with("Reply with exactly the word PONG") {
            "PONG".to_owned()
        } else if text.starts_with("Remember this codeword") {
            "OK".to_owned()
        } else if text.starts_with("What was the codeword") {
            past.iter()
                .rev()
                .find_map(|line| line.strip_prefix("Remember this codeword for later: "))
                .and_then(|rest| rest.split('.').next())
                .unwrap_or("I do not know")
                .to_owned()
        } else {
            format!("echo: {text}")
        };
        self.update(&session, "agent_message_chunk", &reply);
    }
}
