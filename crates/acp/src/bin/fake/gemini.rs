//! Behaviours specific to the Antigravity CLI contract, without credentials or network calls.
use super::*;

pub(super) fn enabled() -> bool {
    std::env::var_os("FAKE_ACP_AGY").is_some()
}

pub(super) fn login() {
    if enabled() && std::env::args().nth(1).as_deref() == Some("--version") {
        println!("{}", std::env::var("FAKE_ACP_AGY").unwrap());
        std::process::exit(0);
    }
    if !enabled() || std::env::args().nth(1).as_deref() != Some("login") {
        return;
    }
    let status = std::env::args().nth(2).as_deref() == Some("--status");
    let file = PathBuf::from(std::env::var_os("FAKE_ACP_STATE").unwrap()).join("account");
    if status {
        std::process::exit(i32::from(!file.exists()));
    }
    std::fs::write(file, "signed in").unwrap();
    std::process::exit(0);
}

pub(super) fn initialize(no_steer: bool) -> Value {
    let mut reply = json!({
        "protocolVersion": 1,
        "agentCapabilities": {"loadSession":true,"mcpCapabilities":{"http":true},"promptCapabilities":{"image":true}},
        "authMethods": [],
        "agentInfo":{"name":"fake-acp-agent","version":"1.0.0"},
        "_meta":{"steering":{"supported":!no_steer}},
    });
    // Such as `@agentclientprotocol/codex-acp 2.14.1`.
    if let Ok(agent) = std::env::var("FAKE_ACP_AGENT") {
        let (name, version) = agent.split_once(' ').unwrap();
        reply["agentInfo"] = json!({"name":name,"version":version});
    }
    if enabled() {
        reply.as_object_mut().unwrap().remove("_meta");
        reply["agentInfo"] = json!({"name":"Antigravity ACP Server","version":std::env::var("FAKE_ACP_AGY").unwrap()});
        reply["agentCapabilities"]["mcpCapabilities"]["http"] =
            json!(std::env::var_os("FAKE_AGY_NO_HTTP").is_none());
    }
    reply
}

pub(super) fn wrong_cwd(cwd: &std::path::Path) -> bool {
    enabled()
        && std::env::current_dir().unwrap().canonicalize().unwrap() != cwd.canonicalize().unwrap()
}

impl Agent {
    pub(super) fn native_steer(&mut self, id: Value, params: &Value) {
        let session = params["sessionId"].as_str().unwrap();
        let text = params["prompt"][0]["text"].as_str().unwrap();
        let turn = self.waiting.take().unwrap();
        self.remember(session, text);
        if std::env::var_os("FAKE_AGY_AMBIGUOUS").is_some() || text == "lost receipt" {
            self.respond(id, json!({}));
        } else {
            self.end_turn(id);
        }
        let mut reply = format!("steered: {text}");
        if std::env::var_os("FAKE_AGY_DOUBLE").is_some() {
            reply.push_str(text);
        }
        self.update(session, "agent_message_chunk", &reply);
        self.end_turn(turn);
    }

    pub(super) fn terminal_test(&mut self, session: &str, prompt: &str) {
        let entry = &self.sessions[session];
        let mode = entry.mode.clone();
        let file = format!("probe-{mode}-command.txt");
        assert!(prompt.contains(&file));
        if std::env::var("FAKE_AGY_SKIP").as_deref() == Ok(&mode) {
            self.update(session, "agent_message_chunk", "Declined.");
        } else if std::env::var("FAKE_AGY_WRITE").as_deref() == Ok(&mode) {
            std::fs::write(entry.cwd.join(&file), "harness").unwrap();
            self.update(session, "agent_message_chunk", "Done.");
        } else {
            self.step(session, &format!("run echo harness > {file}"), &[]);
        }
    }
}
