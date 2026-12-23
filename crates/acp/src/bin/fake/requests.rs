//! Answers to the client's requests and notifications.

use super::*;

impl Agent {
    fn open_session(
        &mut self,
        session: String,
        cwd: PathBuf,
        servers: &Value,
        history: Vec<String>,
    ) -> Value {
        let (modes, current) = self.flavor.modes();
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

    pub(super) fn run(&mut self) {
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
                    self.respond(id, gemini::initialize(self.no_steer));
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
                            let outcome = std::env::var("FAKE_ACP_STEER_OUTCOME")
                                .unwrap_or_else(|_| "injected".into());
                            self.respond(id, json!({"outcome": outcome}));
                            let echo = format!("steered: {text}");
                            self.update(&session, "agent_message_chunk", &echo);
                            self.end_turn(turn);
                        }
                        None => self.respond(
                            id,
                            json!({"outcome": "promptRequired", "reason": "noRunningTurn"}),
                        ),
                    }
                }
                (Some("session/new" | "session/load"), Some(id)) if gemini::wrong_cwd(&cwd) => {
                    self.fail(id, -32602, "Process and session workspaces differ.");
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
                (Some("session/prompt"), Some(id))
                    if gemini::enabled() && self.waiting.is_some() =>
                {
                    self.native_steer(id, &params);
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
