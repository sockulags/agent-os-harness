//! A scripted ACP agent for tests. It speaks plain JSON so the client's typed messages are
//! checked against the wire format, not against themselves.
//!
//! Prompts:
//! - `wait`: sends "waiting" and answers only when the prompt is cancelled.
//! - `write <path>`: asks permission, then writes the file through the client.
//! - anything else: answers "echo: <prompt>".
//!
//! With `FAKE_ACP_STATE` set to a folder, sessions survive a restart and `session/load`
//! replays their prompts.

use std::io::{self, BufRead, Lines, StdinLock, StdoutLock, Write};
use std::path::PathBuf;

use serde_json::{Value, json};

struct Agent {
    lines: Lines<StdinLock<'static>>,
    out: StdoutLock<'static>,
    state: Option<PathBuf>,
    next_request: u64,
    sessions: u64,
    waiting: Option<Value>,
}

impl Agent {
    fn send(&mut self, message: &Value) {
        let _ = writeln!(self.out, "{message}");
        let _ = self.out.flush();
    }

    fn respond(&mut self, id: Value, result: Value) {
        self.send(&json!({"jsonrpc": "2.0", "id": id, "result": result}));
    }

    fn update(&mut self, session: &str, kind: &str, text: &str) {
        self.send(&json!({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": session,
                "update": {"sessionUpdate": kind, "content": {"type": "text", "text": text}},
            },
        }));
    }

    fn call(&mut self, method: &str, params: Value) -> Value {
        self.next_request += 1;
        let id = self.next_request;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        while let Some(Ok(line)) = self.lines.next() {
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if message.get("method").is_none() && message["id"] == json!(id) {
                return message;
            }
        }
        Value::Null
    }

    fn history(&self, session: &str) -> Option<PathBuf> {
        self.state
            .as_ref()
            .map(|dir| dir.join(format!("{session}.log")))
    }

    fn remember(&self, session: &str, text: &str) {
        if let Some(path) = self.history(session) {
            let mut file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
                .expect("state folder is writable");
            let _ = writeln!(file, "{text}");
        }
    }

    fn prompt(&mut self, id: Value, params: &Value) {
        let session = params["sessionId"].as_str().unwrap_or_default().to_owned();
        let text = params["prompt"][0]["text"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        self.remember(&session, &text);
        if text == "wait" {
            self.update(&session, "agent_message_chunk", "waiting");
            self.waiting = Some(id);
            return;
        }
        if let Some(path) = text.strip_prefix("write ") {
            let reply = self.call(
                "session/request_permission",
                json!({
                    "sessionId": session,
                    "toolCall": {"toolCallId": "write-1", "title": format!("Write {path}"), "kind": "edit"},
                    "options": [
                        {"optionId": "allow", "name": "Allow", "kind": "allow_once"},
                        {"optionId": "reject", "name": "Reject", "kind": "reject_once"},
                    ],
                }),
            );
            let outcome = &reply["result"]["outcome"];
            let allowed = outcome["outcome"] == "selected" && outcome["optionId"] == "allow";
            if !allowed {
                self.update(&session, "agent_message_chunk", "permission refused");
            } else {
                let written = self.call(
                    "fs/write_text_file",
                    json!({"sessionId": session, "path": path, "content": "written by fake agent"}),
                );
                match written.get("error") {
                    Some(error) => {
                        let message = format!(
                            "write refused: {}",
                            error["message"].as_str().unwrap_or_default()
                        );
                        self.update(&session, "agent_message_chunk", &message);
                    }
                    None => self.update(&session, "agent_message_chunk", "write done"),
                }
            }
            self.respond(id, json!({"stopReason": "end_turn"}));
            return;
        }
        self.update(&session, "agent_message_chunk", &format!("echo: {text}"));
        self.respond(id, json!({"stopReason": "end_turn"}));
    }

    fn run(&mut self) {
        while let Some(Ok(line)) = self.lines.next() {
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let id = message.get("id").cloned();
            let params = message.get("params").cloned().unwrap_or(Value::Null);
            match (message["method"].as_str(), id) {
                (Some("initialize"), Some(id)) => self.respond(
                    id,
                    json!({
                        "protocolVersion": 1,
                        "agentCapabilities": {"loadSession": true},
                        "authMethods": [],
                        "agentInfo": {"name": "fake-acp-agent", "version": "1"},
                    }),
                ),
                (Some("session/new"), Some(id)) => {
                    self.sessions += 1;
                    let session = format!("fake-{}-{}", std::process::id(), self.sessions);
                    self.respond(id, json!({"sessionId": session}));
                }
                (Some("session/load"), Some(id)) => {
                    let session = params["sessionId"].as_str().unwrap_or_default().to_owned();
                    let past = self
                        .history(&session)
                        .and_then(|path| std::fs::read_to_string(path).ok())
                        .unwrap_or_default();
                    for text in past.lines() {
                        self.update(&session, "user_message_chunk", text);
                    }
                    self.respond(id, json!({}));
                }
                (Some("session/prompt"), Some(id)) => self.prompt(id, &params),
                (Some("session/cancel"), None) => {
                    if let Some(id) = self.waiting.take() {
                        self.respond(id, json!({"stopReason": "cancelled"}));
                    }
                }
                (Some(method), Some(id)) => self.send(&json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": {"code": -32601, "message": format!("fake agent has no {method}")},
                })),
                _ => {}
            }
        }
    }
}

fn main() {
    let mut agent = Agent {
        lines: io::stdin().lock().lines(),
        out: io::stdout().lock(),
        state: std::env::var_os("FAKE_ACP_STATE").map(PathBuf::from),
        next_request: 0,
        sessions: 0,
        waiting: None,
    };
    agent.run();
}
