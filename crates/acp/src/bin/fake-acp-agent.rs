//! A scripted ACP agent for tests. It speaks plain JSON so the client's typed messages are
//! checked against the wire format, not against themselves.
//!
//! Prompts:
//! - `wait`, or one starting `Count from 1 to`: streams one chunk, then answers only when the
//!   prompt is cancelled.
//! - `write <path>`: asks permission, then writes the file through the client.
//! - `Create a file named <name> ... containing exactly the text: <text>`: the same, in the
//!   session's folder. `␤` in the text is a line break.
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
//! A prompt with a blank line runs only its last block (before an "Attached by the user:" list), line by line, in one turn: that is the
//! message after any session context. A line `wait` there ends the steps and leaves
//! the turn open until it is cancelled.
//!
//! Environment:
//! - `FAKE_ACP_SCRIPTS`: ordered prompt matches with optional project file conditions and scripted replies.
//! - `FAKE_ACP_STATE`: a folder; sessions survive a restart and `session/load` replays them.
//! - `FAKE_ACP_YOLO`: in its default `auto` mode the agent writes files itself without asking.
//! - `FAKE_ACP_CODEX`: like Codex, modes `read-only`, `agent` (default) and `full-access`; it
//!   writes without asking except in `read-only`, where it asks before every write.
//! - `FAKE_ACP_CLAUDE`: like Claude, modes `default`, `acceptEdits` and `plan`; `plan` never
//!   writes and only asks to leave the mode, as `ExitPlanMode` does.
//! - `FAKE_ACP_SIGNED_OUT`: `session/new` fails with an authentication error.
//! - `FAKE_ACP_NO_MCP`: offers MCP over HTTP but ignores the servers it is given.
//! - `FAKE_ACP_LOAD_IN_USE`: `session/load` fails the way Codex does when another process
//!   still holds the session.
//! - `FAKE_ACP_NO_STEER`: the agent does not advertise or take `_session/steering`.
//! - `FAKE_ACP_CHILD`: the agent starts a child that connects to this loopback address
//!   and blocks until the test closes its socket or the supervisor stops the child.

use std::collections::HashMap;
use std::io::{self, BufRead, Lines, Read, StdinLock, StdoutLock, Write};
use std::path::PathBuf;

use serde_json::{Value, json};

#[path = "fake/mcp.rs"]
mod mcp;
use mcp::McpServer;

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
    flavor: Flavor,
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
        let mode = self.sessions.get(session).map_or("", |s| s.mode.as_str());
        let on_write = self.flavor.on_write(mode);
        if on_write == OnWrite::Ignore {
            self.update(session, "agent_message_chunk", "No action taken.");
            return;
        }
        if on_write == OnWrite::Write {
            let result = path
                .parent()
                .map_or(Ok(()), std::fs::create_dir_all)
                .and_then(|()| std::fs::write(&path, content));
            match result {
                Ok(()) => self.update(session, "agent_message_chunk", "write done"),
                Err(error) => self.update(
                    session,
                    "agent_message_chunk",
                    &format!("write failed: {error}"),
                ),
            }
            return;
        }
        let tool_call = if on_write == OnWrite::AskToLeave {
            json!({"toolCallId": "plan-1", "title": "Ready to code?", "kind": "switch_mode"})
        } else {
            json!({"toolCallId": "write-1", "title": format!("Write {}", path.display()),
                "kind": "edit", "locations": [{"path": path}]})
        };
        let reply = self.call(
            "session/request_permission",
            json!({
                "sessionId": session,
                "toolCall": tool_call,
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
        } else if on_write == OnWrite::AskToLeave {
            self.update(session, "agent_message_chunk", "plan mode: no changes made");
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
        if let Ok(mode) = std::env::var("FAKE_ACP_QUOTA")
            && text.ends_with("which model")
            && self
                .sessions
                .get(&session)
                .is_some_and(|s| s.model == "standard")
        {
            if mode == "partial" {
                self.update(&session, "agent_message_chunk", "partial work");
            }
            self.fail(id, 429, "usage_limit_reached");
            return;
        }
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
        // A prompt Harness built ends with the user's message after a blank line; each of its lines
        // is one step of the turn.
        self.images = params["prompt"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|block| block["type"] == "image")
            .count();
        let message = text
            .rsplit("\n\n")
            .find(|block| !block.starts_with("Attached by the user:"))
            .unwrap_or_default()
            .to_owned();
        let scripts = std::env::var("FAKE_ACP_SCRIPTS")
            .ok()
            .and_then(|json| serde_json::from_str::<Vec<Value>>(&json).ok())
            .unwrap_or_default();
        let message = if gemini::enabled() && text.starts_with("Use the skill `present`") {
            // Follow the explicit skill request sent from a chat.
            r#"Call the tool read_skill of the MCP server named harness with arguments {"id":"global:present"}"#
        } else {
            &message
        };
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
            .unwrap_or(message);
        for line in message
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
        {
            if matches!(line, "wait" | "silence") {
                if line == "wait" {
                    self.update(&session, "agent_message_chunk", "waiting");
                }
                self.waiting = Some(id);
                return;
            }
            if line == "die" {
                std::process::exit(1);
            }
            if let Some(why) = line.strip_prefix("fail ") {
                self.fail(id, -32603, why);
                return;
            }
            self.step(&session, line, &past);
        }
        self.end_turn(id);
    }
}

#[path = "fake/flavor.rs"]
mod flavor;
use flavor::{Flavor, OnWrite};
#[path = "fake/models.rs"]
mod models;
use models::config_options;

#[path = "fake/gemini.rs"]
mod gemini;

#[path = "fake/requests.rs"]
mod requests;
#[path = "fake/steps.rs"]
mod steps;

fn main() {
    gemini::login();

    if let Ok(address) = std::env::var("FAKE_ACP_CHILD_SOCKET") {
        let mut socket = std::net::TcpStream::connect(address).unwrap();
        // If shutdown fails, dropping the test socket lets this child exit.
        assert_eq!(socket.read(&mut [0]).unwrap(), 0);
        return;
    }
    if let Some(address) = std::env::var_os("FAKE_ACP_CHILD") {
        let me = std::env::current_exe().expect("own path");
        let mut child = std::process::Command::new(me)
            .env_remove("FAKE_ACP_CHILD")
            .env("FAKE_ACP_CHILD_SOCKET", address)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("start the child");
        std::thread::spawn(move || child.wait());
    }
    let mut agent = Agent {
        lines: io::stdin().lock().lines(),
        out: io::stdout().lock(),
        state: std::env::var_os("FAKE_ACP_STATE").map(PathBuf::from),
        flavor: Flavor::from_env(),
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
