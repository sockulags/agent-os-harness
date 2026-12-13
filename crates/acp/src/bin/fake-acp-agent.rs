//! A scripted ACP agent for tests. It speaks plain JSON so the client's typed messages are
//! checked against the wire format, not against themselves.
//!
//! Prompts:
//! - `wait`, or one starting `Count from 1 to`: streams one chunk, then answers only when the
//!   prompt is cancelled.
//! - `write <path>`: asks permission, then writes the file through the client.
//! - `Create a file named <name> ... containing exactly the text: <text>`: the same, in the
//!   session's folder.
//! - `Remember this codeword for later: <word>.` and `What was the codeword ...`: recall.
//! - `Reply with exactly the word PONG ...`: answers PONG.
//! - `Call the tool <tool> of the MCP server named <name> ...`: calls the tool over HTTP with
//!   the headers from `session/new`, and answers with the tool's text. A trailing
//!   `with arguments <json>` passes those arguments.
//! - `plan: <a>; <b>`: sends a plan with those entries.
//! - `run <command>`: asks permission to run a shell command, and says whether it may.
//! - `say <text>`: answers the text.
//! - `which model`: answers `model: <value>`; sessions offer a `model` config option with the
//!   values `standard` (the default) and `strong`.
//! - `which effort`: answers `effort: <value>`; sessions also offer an `effort` option in the
//!   `thought_level` category: `low`, `medium` (the default), `high`.
//! - `diff <path>`: reports an edit of the file as a completed tool call with a diff (one line
//!   becomes two lines), without writing it.
//! - `image`: sends a small PNG as an image block.
//! - `which images`: answers `images: <n>`, the image blocks in the prompt.
//! - `which servers`: answers `servers: <name> (<type>), ...` for the MCP servers of
//!   `session/new`.
//! - anything else: answers "echo: <prompt>".
//!
//! Steering (`_session/steering`): while a `wait` turn is open, the agent answers
//! `steered: <text>` and ends that turn; with no open turn it answers `promptRequired`.
//!
//! A prompt with a blank line runs only its last block (before an "Attached by Lucas:" list), line by line, in one turn: that is the
//! message after the preamble Harness puts first. A line `wait` there ends the steps and leaves
//! the turn open until it is cancelled.
//!
//! Environment:
//! - `FAKE_ACP_SCRIPTS`: ordered prompt matches with optional project file conditions and scripted replies.
//! - `FAKE_ACP_STATE`: a folder; sessions survive a restart and `session/load` replays them.
//! - `FAKE_ACP_YOLO`: in its default `auto` mode the agent writes files itself without asking.
//! - `FAKE_ACP_CODEX`: like Codex, modes `read-only`, `agent` (default) and `full-access`; it
//!   writes without asking except in `read-only`, where it asks before every write.
//! - `FAKE_ACP_SIGNED_OUT`: `session/new` fails with an authentication error.
//! - `FAKE_ACP_NO_MCP`: offers MCP over HTTP but ignores the servers it is given.
//! - `FAKE_ACP_LOAD_IN_USE`: `session/load` fails the way Codex does when another process
//!   still holds the session.
//! - `FAKE_ACP_NO_STEER`: the agent does not advertise or take `_session/steering`.
//! - `FAKE_ACP_CHILD`: a file; the agent starts a copy of itself that waits forever, as an
//!   adapter's own server would, and writes that copy's process id there.

use std::collections::HashMap;
use std::io::{self, BufRead, Lines, Read, StdinLock, StdoutLock, Write};
use std::path::PathBuf;

use serde_json::{Value, json};

/// An MCP server over HTTP, as given in `session/new`.
#[derive(Clone)]
struct McpServer {
    name: String,
    url: String,
    headers: Vec<(String, String)>,
}

impl McpServer {
    fn parse(servers: &Value) -> Vec<Self> {
        servers
            .as_array()
            .into_iter()
            .flatten()
            .filter(|server| server["type"] == "http")
            .map(|server| McpServer {
                name: server["name"].as_str().unwrap_or_default().to_owned(),
                url: server["url"].as_str().unwrap_or_default().to_owned(),
                headers: server["headers"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|header| {
                        (
                            header["name"].as_str().unwrap_or_default().to_owned(),
                            header["value"].as_str().unwrap_or_default().to_owned(),
                        )
                    })
                    .collect(),
            })
            .collect()
    }

    /// One JSON-RPC request over a bare HTTP/1.1 POST.
    fn post(&self, body: &Value) -> Result<Value, String> {
        let rest = self.url.strip_prefix("http://").ok_or("not an http url")?;
        let (address, path) = rest.split_once('/').unwrap_or((rest, ""));
        let body = body.to_string();
        let mut request = format!(
            "POST /{path} HTTP/1.1\r\nHost: {address}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n",
            body.len()
        );
        for (name, value) in &self.headers {
            request.push_str(&format!("{name}: {value}\r\n"));
        }
        request.push_str("\r\n");
        request.push_str(&body);
        let mut stream = std::net::TcpStream::connect(address).map_err(|e| e.to_string())?;
        stream
            .write_all(request.as_bytes())
            .map_err(|e| e.to_string())?;
        let mut response = String::new();
        stream
            .read_to_string(&mut response)
            .map_err(|e| e.to_string())?;
        let (head, body) = response.split_once("\r\n\r\n").unwrap_or((&response, ""));
        if !head.starts_with("HTTP/1.1 2") {
            return Err(head.lines().next().unwrap_or_default().to_owned());
        }
        if body.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(body).map_err(|e| e.to_string())
    }

    fn call_tool(&self, tool: &str, arguments: Value) -> Result<String, String> {
        self.post(
            &json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "fake-acp-agent", "version": "1.0.0"},
            }}),
        )?;
        self.post(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))?;
        let reply = self.post(&json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": tool, "arguments": arguments}}))?;
        Ok(reply["result"]["content"][0]["text"]
            .as_str()
            .unwrap_or_default()
            .to_owned())
    }
}

struct Session {
    cwd: PathBuf,
    mcp: Vec<McpServer>,
    /// Every server `session/new` named, stdio ones too.
    servers: Vec<String>,
    mode: String,
    model: String,
    effort: String,
    history: Vec<String>,
}

struct Agent {
    lines: Lines<StdinLock<'static>>,
    out: StdoutLock<'static>,
    state: Option<PathBuf>,
    yolo: bool,
    codex: bool,
    signed_out: bool,
    load_in_use: bool,
    ignore_mcp: bool,
    no_steer: bool,
    next_request: u64,
    sessions_started: u64,
    sessions: HashMap<String, Session>,
    waiting: Option<Value>,
    /// Image blocks in the prompt being answered.
    images: usize,
}

impl Agent {
    fn send(&mut self, message: &Value) {
        let _ = writeln!(self.out, "{message}");
        let _ = self.out.flush();
    }

    fn respond(&mut self, id: Value, result: Value) {
        self.send(&json!({"jsonrpc": "2.0", "id": id, "result": result}));
    }

    fn fail(&mut self, id: Value, code: i64, message: &str) {
        self.send(
            &json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}),
        );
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

    fn end_turn(&mut self, id: Value) {
        self.respond(
            id,
            json!({
                "stopReason": "end_turn",
                "usage": {"totalTokens": 12, "inputTokens": 10, "outputTokens": 2},
            }),
        );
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

    fn modes(&self) -> (Vec<&'static str>, &'static str) {
        if self.yolo {
            (vec!["read-only", "auto", "ask"], "auto")
        } else if self.codex {
            (vec!["read-only", "agent", "full-access"], "agent")
        } else {
            (vec!["default", "read-only"], "default")
        }
    }

    fn history_file(&self, session: &str) -> Option<PathBuf> {
        self.state
            .as_ref()
            .map(|dir| dir.join(format!("{session}.log")))
    }

    fn remember(&mut self, session: &str, text: &str) {
        if let Some(path) = self.history_file(session) {
            let mut file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
                .expect("state folder is writable");
            let _ = writeln!(file, "{text}");
        }
        if let Some(entry) = self.sessions.get_mut(session) {
            entry.history.push(text.to_owned());
        }
    }

    fn write(&mut self, session: &str, path: PathBuf, content: &str) {
        let mode = self
            .sessions
            .get(session)
            .map(|entry| entry.mode.clone())
            .unwrap_or_default();
        if (self.yolo && mode == "auto") || (self.codex && mode != "read-only") {
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = std::fs::write(&path, content);
            self.update(session, "agent_message_chunk", "write done");
            return;
        }
        let reply = self.call(
            "session/request_permission",
            json!({
                "sessionId": session,
                "toolCall": {
                    "toolCallId": "write-1",
                    "title": format!("Write {}", path.display()),
                    "kind": "edit",
                    "locations": [{"path": path}],
                },
                "options": [
                    {"optionId": "allow", "name": "Allow", "kind": "allow_once"},
                    {"optionId": "reject", "name": "Reject", "kind": "reject_once"},
                ],
            }),
        );
        let outcome = &reply["result"]["outcome"];
        let allowed = outcome["outcome"] == "selected" && outcome["optionId"] == "allow";
        if !allowed {
            self.update(session, "agent_message_chunk", "permission refused");
        } else {
            let written = self.call(
                "fs/write_text_file",
                json!({"sessionId": session, "path": path, "content": content}),
            );
            match written.get("error") {
                Some(error) => {
                    let message = format!(
                        "write refused: {}",
                        error["message"].as_str().unwrap_or_default()
                    );
                    self.update(session, "agent_message_chunk", &message);
                }
                None => self.update(session, "agent_message_chunk", "write done"),
            }
        }
    }

    fn prompt(&mut self, id: Value, params: &Value) {
        if let Some(path) = std::env::var_os("FAKE_ACP_PROMPT_MARKER") {
            std::fs::write(path, "prompt").unwrap();
        }
        let session = params["sessionId"].as_str().unwrap_or_default().to_owned();
        let text = params["prompt"][0]["text"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let past = self
            .sessions
            .get(&session)
            .map(|entry| entry.history.clone())
            .unwrap_or_default();
        self.remember(&session, &text);
        if text == "wait" || text.starts_with("Count from 1 to") {
            let first = if text == "wait" { "waiting" } else { "1" };
            self.update(&session, "agent_message_chunk", first);
            self.waiting = Some(id);
            return;
        }
        // A prompt Harness built ends with Lucas's message after a blank line; each of its lines
        // is one step of the turn.
        self.images = params["prompt"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|block| block["type"] == "image")
            .count();
        let message = text
            .rsplit("\n\n")
            .find(|block| !block.starts_with("Attached by Lucas:"))
            .unwrap_or_default()
            .to_owned();
        let scripts = std::env::var("FAKE_ACP_SCRIPTS")
            .ok()
            .and_then(|json| serde_json::from_str::<Vec<Value>>(&json).ok())
            .unwrap_or_default();
        let message = scripts
            .iter()
            .find(|rule| {
                rule["contains"]
                    .as_str()
                    .is_some_and(|pattern| text.contains(pattern))
                    && rule["exists"]
                        .as_str()
                        .is_none_or(|path| self.sessions[&session].cwd.join(path).exists())
            })
            .and_then(|rule| rule["reply"].as_str())
            .unwrap_or(&message);
        let lines: Vec<&str> = message
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        for line in &lines {
            if *line == "wait" {
                self.update(&session, "agent_message_chunk", "waiting");
                self.waiting = Some(id);
                return;
            }
            self.step(&session, line, &past);
        }
        self.end_turn(id);
    }

    fn step(&mut self, session: &str, text: &str, past: &[String]) {
        let session = session.to_owned();
        if let Some(said) = text.strip_prefix("say ") {
            self.update(&session, "agent_message_chunk", said);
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
        if text == "image" {
            self.send(&json!({
                "jsonrpc": "2.0",
                "method": "session/update",
                "params": {"sessionId": session, "update": {
                    "sessionUpdate": "agent_message_chunk",
                    // The PNG signature: enough for a file the thread shows.
                    "content": {"type": "image", "mimeType": "image/png", "data": "iVBORw0KGgo="},
                }},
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
        if let Some(rest) = text.strip_prefix("Call the tool ") {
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
            self.update(&session, "agent_message_chunk", &reply);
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

    fn open_session(
        &mut self,
        session: String,
        cwd: PathBuf,
        servers: &Value,
        history: Vec<String>,
    ) -> Value {
        let (modes, current) = self.modes();
        let mcp = if self.ignore_mcp {
            Vec::new()
        } else {
            McpServer::parse(servers)
        };
        self.sessions.insert(
            session,
            Session {
                cwd,
                mcp,
                servers: servers
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|server| {
                        let kind = server["type"].as_str().unwrap_or("stdio");
                        format!("{} ({kind})", server["name"].as_str().unwrap_or_default())
                    })
                    .collect(),
                mode: current.to_owned(),
                model: "standard".into(),
                effort: "medium".into(),
                history,
            },
        );
        json!({
            "currentModeId": current,
            "availableModes": modes.iter().map(|id| json!({"id": id, "name": id})).collect::<Vec<_>>(),
        })
    }

    fn run(&mut self) {
        while let Some(Ok(line)) = self.lines.next() {
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let id = message.get("id").cloned();
            let params = message.get("params").cloned().unwrap_or(Value::Null);
            let cwd = PathBuf::from(params["cwd"].as_str().unwrap_or_default());
            match (message["method"].as_str(), id) {
                (Some("initialize"), Some(id)) => {
                    if let Ok(address) = std::env::var("FAKE_ACP_HOLD_INIT") {
                        let mut gate = std::net::TcpStream::connect(address).unwrap();
                        gate.read_exact(&mut [0]).unwrap();
                    }
                    let steering = !self.no_steer;
                    self.respond(
                        id,
                        json!({
                            "protocolVersion": 1,
                            "agentCapabilities": {"loadSession": true, "mcpCapabilities": {"http": true}, "promptCapabilities": {"image": true}},
                            "authMethods": [],
                            "agentInfo": {"name": "fake-acp-agent", "version": "1.0.0"},
                            "_meta": {"steering": {"supported": steering}},
                        }),
                    );
                }
                (Some("_session/steering"), Some(id)) if !self.no_steer => {
                    let session = params["sessionId"].as_str().unwrap_or_default().to_owned();
                    let text = params["prompt"][0]["text"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned();
                    match self.waiting.take() {
                        Some(turn) => {
                            self.remember(&session, &text);
                            self.respond(id, json!({"outcome": "injected"}));
                            self.update(
                                &session,
                                "agent_message_chunk",
                                &format!("steered: {text}"),
                            );
                            self.end_turn(turn);
                        }
                        None => self.respond(
                            id,
                            json!({"outcome": "promptRequired", "reason": "noRunningTurn"}),
                        ),
                    }
                }
                (Some("session/new"), Some(id)) if self.signed_out => {
                    self.fail(id, -32000, "Authentication required");
                }
                (Some("session/new"), Some(id)) => {
                    self.sessions_started += 1;
                    let session = format!("fake-{}-{}", std::process::id(), self.sessions_started);
                    let modes =
                        self.open_session(session.clone(), cwd, &params["mcpServers"], Vec::new());
                    self.respond(
                        id,
                        json!({"sessionId": session, "modes": modes, "configOptions": config_options("standard", "medium")}),
                    );
                }
                (Some("session/load"), Some(id)) if self.load_in_use => {
                    self.fail(
                        id,
                        -32600,
                        "Invalid request: This Codex session is in use by another Codex client",
                    );
                }
                (Some("session/load"), Some(id)) => {
                    let session = params["sessionId"].as_str().unwrap_or_default().to_owned();
                    let past: Vec<String> = self
                        .history_file(&session)
                        .and_then(|path| std::fs::read_to_string(path).ok())
                        .unwrap_or_default()
                        .lines()
                        .map(str::to_owned)
                        .collect();
                    for text in &past {
                        self.update(&session, "user_message_chunk", text);
                    }
                    let modes = self.open_session(session, cwd, &params["mcpServers"], past);
                    self.respond(
                        id,
                        json!({"modes": modes, "configOptions": config_options("standard", "medium")}),
                    );
                }
                (Some("session/set_mode"), Some(id)) => {
                    let session = params["sessionId"].as_str().unwrap_or_default();
                    let mode = params["modeId"].as_str().unwrap_or_default().to_owned();
                    if let Some(entry) = self.sessions.get_mut(session) {
                        entry.mode = mode;
                    }
                    self.respond(id, json!({}));
                }
                (Some("session/set_config_option"), Some(id)) => {
                    let session = params["sessionId"].as_str().unwrap_or_default();
                    let value = params["value"].as_str().unwrap_or_default().to_owned();
                    match self.sessions.get_mut(session) {
                        Some(entry)
                            if params["configId"] == "model"
                                && ["standard", "strong"].contains(&value.as_str()) =>
                        {
                            entry.model = value.clone();
                        }
                        Some(entry)
                            if params["configId"] == "effort"
                                && ["low", "medium", "high"].contains(&value.as_str()) =>
                        {
                            entry.effort = value.clone();
                        }
                        _ => {
                            self.fail(id, -32602, "no such option value");
                            continue;
                        }
                    }
                    let entry = &self.sessions[session];
                    let options = config_options(&entry.model, &entry.effort);
                    self.respond(id, json!({"configOptions": options}));
                }
                (Some("session/prompt"), Some(id)) => self.prompt(id, &params),
                (Some("session/cancel"), None) => {
                    if let Some(marker) = std::env::var_os("FAKE_ACP_IGNORE_CANCEL") {
                        let session = params["sessionId"].as_str().unwrap();
                        let server = self.sessions[session]
                            .mcp
                            .iter()
                            .find(|server| server.name == "harness")
                            .unwrap();
                        let reply = server
                            .call_tool("ask_user", json!({"question":"Continue revoked work?"}))
                            .unwrap();
                        let path = self.sessions[session].cwd.join("README.md");
                        let read = self.call(
                            "fs/read_text_file",
                            json!({"sessionId":session,"path":path}),
                        );
                        std::fs::write(marker, json!({"question":reply,"read":read}).to_string())
                            .unwrap();
                        continue;
                    }
                    if let Some(id) = self.waiting.take() {
                        self.respond(id, json!({"stopReason": "cancelled"}));
                    }
                }
                (Some(method), Some(id)) => {
                    self.fail(id, -32601, &format!("fake agent has no {method}"));
                }
                _ => {}
            }
        }
    }
}

/// The model choice the fake offers in `session/new`: `standard` or `strong`.
fn config_options(model: &str, effort: &str) -> Value {
    let mut models = vec![json!({"value":"standard","name":"Standard"})];
    if !std::env::var_os("FAKE_ACP_RETIRE_STRONG").is_some_and(|path| PathBuf::from(path).exists())
    {
        models.push(json!({"value":"strong","name":"Strong"}));
    }
    json!([
        {
            "id": "model",
            "name": "Model",
            "category": "model",
            "type": "select",
            "currentValue": model,
            "options": models,
        },
        {
            "id": "effort",
            "name": "Effort",
            "category": "thought_level",
            "type": "select",
            "currentValue": effort,
            "options": [
                {"value": "low", "name": "Low"},
                {"value": "medium", "name": "Medium"},
                {"value": "high", "name": "High"},
            ],
        },
    ])
}

fn main() {
    if std::env::var_os("FAKE_ACP_WAIT_FOREVER").is_some() {
        loop {
            std::thread::park();
        }
    }
    if let Some(file) = std::env::var_os("FAKE_ACP_CHILD") {
        let me = std::env::current_exe().expect("own path");
        let mut child = std::process::Command::new(me)
            .env_remove("FAKE_ACP_CHILD")
            .env("FAKE_ACP_WAIT_FOREVER", "1")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("start the child");
        std::fs::write(file, child.id().to_string()).expect("write the child's id");
        std::thread::spawn(move || child.wait());
    }
    let mut agent = Agent {
        lines: io::stdin().lock().lines(),
        out: io::stdout().lock(),
        state: std::env::var_os("FAKE_ACP_STATE").map(PathBuf::from),
        yolo: std::env::var_os("FAKE_ACP_YOLO").is_some(),
        codex: std::env::var_os("FAKE_ACP_CODEX").is_some(),
        signed_out: std::env::var_os("FAKE_ACP_SIGNED_OUT").is_some(),
        load_in_use: std::env::var_os("FAKE_ACP_LOAD_IN_USE").is_some(),
        ignore_mcp: std::env::var_os("FAKE_ACP_NO_MCP").is_some(),
        no_steer: std::env::var_os("FAKE_ACP_NO_STEER").is_some(),
        next_request: 0,
        sessions_started: 0,
        sessions: HashMap::new(),
        waiting: None,
        images: 0,
    };
    agent.run();
}
