//! Harness's MCP server for agents: streamable HTTP on 127.0.0.1, inside the Harness process.
//!
//! Each agent session gets its own token, sent by the agent as `Authorization: Bearer <token>`.
//! The token picks the session's tool handler, so one server serves every session and a request
//! without a known token is refused. Answers are plain JSON; the server opens no event streams.

use std::collections::HashMap;
use std::future::Future;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Component, Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use harness_acp::schema as acp;
use harness_contracts::{ExtraMcpServer, McpSettings, McpTarget};
use serde_json::{Value, json};
use tokio::sync::oneshot;

/// The name agents see for Harness's server.
pub const SERVER_NAME: &str = "harness";

/// MCP protocol versions this server speaks, newest first.
const PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

/// What a tool call returns to the agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolOutcome {
    pub text: String,
    pub is_error: bool,
}

impl ToolOutcome {
    pub fn ok(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            is_error: false,
        }
    }

    pub fn refused(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            is_error: true,
        }
    }
}

pub type ToolFuture = Pin<Box<dyn Future<Output = ToolOutcome> + Send>>;

/// Runs the tools for one agent session.
pub trait ToolHandler: Send + Sync {
    fn call(&self, tool: &str, arguments: Value) -> ToolFuture;

    /// The tools this session lists and may call, with their input schemas.
    fn tools(&self) -> Value {
        tools()
    }
}

/// The token an agent session uses to reach its tools.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpSession {
    token: String,
}

type Sessions = Arc<Mutex<HashMap<String, Arc<dyn ToolHandler>>>>;

pub struct McpServer {
    address: SocketAddr,
    sessions: Sessions,
    shutdown: Option<oneshot::Sender<()>>,
}

impl McpServer {
    /// Binds 127.0.0.1 on the configured port and serves until dropped.
    pub async fn start(settings: &McpSettings) -> std::io::Result<Self> {
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, settings.port)).await?;
        let address = listener.local_addr()?;
        let sessions: Sessions = Arc::default();
        let app = Router::new()
            .route("/mcp", post(handle).get(no_stream).delete(no_stream))
            .with_state(Arc::clone(&sessions));
        let (shutdown, stopped) = oneshot::channel::<()>();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = stopped.await;
                })
                .await;
        });
        Ok(Self {
            address,
            sessions,
            shutdown: Some(shutdown),
        })
    }

    pub fn url(&self) -> String {
        format!("http://{}/mcp", self.address)
    }

    /// Opens a session with its own token. The handler runs every tool call made with it.
    pub fn register(&self, handler: Arc<dyn ToolHandler>) -> std::io::Result<McpSession> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| std::io::Error::other(error.to_string()))?;
        let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        self.lock().insert(token.clone(), handler);
        Ok(McpSession { token })
    }

    /// Ends a session; its token is refused from then on.
    pub fn unregister(&self, session: &McpSession) {
        self.lock().remove(&session.token);
    }

    /// The entry for `mcpServers` in `session/new` and `session/load`.
    pub fn acp_server(&self, session: &McpSession) -> acp::McpServer {
        acp::McpServer::Http(
            acp::McpServerHttp::new(SERVER_NAME, self.url()).headers(vec![acp::HttpHeader::new(
                "Authorization",
                format!("Bearer {}", session.token),
            )]),
        )
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<dyn ToolHandler>>> {
        self.sessions
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Spec 44: the extra servers from the `mcpServers` setting that `target` gets, in ACP's form.
/// Harness's own server keeps its name, so an entry cannot take its place.
pub fn extra_servers(
    servers: &[ExtraMcpServer],
    target: McpTarget,
) -> Result<Vec<acp::McpServer>, String> {
    servers
        .iter()
        .filter(|server| server.to.contains(&target))
        .map(|server| {
            if server.name == SERVER_NAME {
                return Err(format!(
                    "mcpServers: `{SERVER_NAME}` is Harness's own server; pick another name"
                ));
            }
            match (&server.command, &server.url) {
                (Some(command), None) => Ok(acp::McpServer::Stdio(
                    acp::McpServerStdio::new(&server.name, command)
                        .args(server.args.clone())
                        .env(
                            server
                                .env
                                .iter()
                                .map(|(name, value)| acp::EnvVariable::new(name, value))
                                .collect(),
                        ),
                )),
                (None, Some(url)) => Ok(acp::McpServer::Http(
                    acp::McpServerHttp::new(&server.name, url).headers(
                        server
                            .headers
                            .iter()
                            .map(|(name, value)| acp::HttpHeader::new(name, value))
                            .collect(),
                    ),
                )),
                _ => Err(format!(
                    "mcpServers: `{}` needs either a command or a url, not both",
                    server.name
                )),
            }
        })
        .collect()
}

impl Drop for McpServer {
    fn drop(&mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
    }
}

async fn no_stream() -> Response {
    (StatusCode::METHOD_NOT_ALLOWED, [(header::ALLOW, "POST")]).into_response()
}

fn json_response(value: Value) -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json")],
        value.to_string(),
    )
        .into_response()
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

/// A browser page could reach 127.0.0.1; only requests without an origin or from a local one
/// get through.
fn local_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN) else {
        return true;
    };
    let origin = origin.to_str().unwrap_or_default();
    ["http://127.0.0.1", "http://localhost"]
        .iter()
        .any(|local| origin == *local || origin.starts_with(&format!("{local}:")))
}

async fn handle(State(sessions): State<Sessions>, headers: HeaderMap, body: Bytes) -> Response {
    if !local_origin(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    let handler = token.and_then(|token| {
        sessions
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(token)
            .cloned()
    });
    let Some(handler) = handler else {
        return (StatusCode::UNAUTHORIZED, "unknown or missing session token").into_response();
    };
    let message: Value = match serde_json::from_slice(&body) {
        Ok(message) => message,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                [(header::CONTENT_TYPE, "application/json")],
                rpc_error(Value::Null, -32700, "parse error").to_string(),
            )
                .into_response();
        }
    };
    let (Some(method), Some(id)) = (message["method"].as_str(), message.get("id").cloned()) else {
        // Notifications and responses need no answer.
        return StatusCode::ACCEPTED.into_response();
    };
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    let reply = match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOL_VERSIONS
                .iter()
                .find(|version| **version == asked)
                .unwrap_or(&PROTOCOL_VERSIONS[0]);
            json!({"jsonrpc": "2.0", "id": id, "result": {
                "protocolVersion": version,
                "capabilities": {"tools": {"listChanged": false}},
                "serverInfo": {"name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION")},
            }})
        }
        "ping" => json!({"jsonrpc": "2.0", "id": id, "result": {}}),
        "tools/list" => json!({"jsonrpc": "2.0", "id": id, "result": {"tools": handler.tools()}}),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or_default();
            let listed = handler.tools();
            let known = listed
                .as_array()
                .into_iter()
                .flatten()
                .any(|tool| tool["name"] == name);
            if !known {
                rpc_error(id, -32602, &format!("no tool named `{name}`"))
            } else {
                let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
                let outcome = handler.call(name, arguments).await;
                json!({"jsonrpc": "2.0", "id": id, "result": {
                    "content": [{"type": "text", "text": outcome.text}],
                    "isError": outcome.is_error,
                }})
            }
        }
        other => rpc_error(id, -32601, &format!("no method `{other}`")),
    };
    json_response(reply)
}

#[cfg(test)]
const TOOL_NAMES: [&str; 6] = [
    "read_playbook",
    "begin_stage",
    "end_run",
    "gate_status",
    "write_task_list",
    "ask_user",
];

/// The phase 1 tools and their input schemas.
pub fn tools() -> Value {
    json!([
        {
            "name": "read_playbook",
            "description": "Read the selected agent-os work skill (`SKILL.md`) or a file it references. Paths are relative to `skills/work/`.",
            "inputSchema": {
                "type": "object",
                "properties": {"path": {"type": "string", "description": "Path under skills/work/."}},
                "required": ["path"],
            },
        },
        {
            "name": "begin_stage",
            "description": "For a standalone page, diagram or visualization call show_html directly. Deliver requested files with show_media. Skip implementation stages and reports for these outputs when no project code changes. Otherwise start or resume a stage with its observable outcome. This MCP session supplies the host binding and success is the receipt. Reuse the run name. Ask me requires a task list first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "journey": {"type": "string"},
                    "stage": {"type": "string"},
                    "run": {"type": "string", "description": "The run id, to continue a run."},
                    "check": {"type": "string", "description": "What observable result would show the request is met? State this on the first stage. Later stages inherit it. For a bounded goal use 'Bounded goal: outcome | criterion | criterion'. Record each criterion verbatim as a claim in evidence.json."},
                    "baseline": {"type": "string", "description": "Path of the baseline under the run's evidence folder."},
                },
                "required": ["journey", "stage"],
            },
        },
        {
            "name": "end_run",
            "description": "Finish the run. Code changes need verified evidence and review. Harness schedules required independent reviews. Read-only answers and standalone outputs need no report.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "gate_status",
            "description": "Check the run, permissions and evidence instructions. Use begin_stage, gate_status and end_run for the work skill’s gate.mjs commands.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "write_task_list",
            "description": "Start a fresh list for new work or update the current list beside the thread. At Ask me, write the list before begin_stage. For a dependency graph give every step a unique id, list prerequisites first in dependsOn, and use that id as the delegated worker group. Keep steps under 80 characters.",
            "inputSchema": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {
                    "type": "object",
                    "properties": {
                        "text": {"type": "string"},
                        "id": {"type": "string"},
                        "dependsOn": {"type": "array", "items": {"type": "string"}},
                        "status": {"type": "string", "enum": ["pending", "in_progress", "completed"]},
                    },
                    "required": ["text"],
                }}},
                "required": ["items"],
            },
        },
        {
            "name": "ask_user",
            "description": "Ask Lucas a question on a card in the thread. Put each choice in `options` as a short label, not in the question text: the card shows them as buttons. Without options he types an answer. If he has not answered within a short while you are told so: end your turn then, and his answer arrives as his next message.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "question": {"type": "string", "description": "The question alone, without the choices."},
                    "options": {"type": "array", "items": {"type": "string"}, "description": "The choices, each a short label."},
                    "recommended": {"type": "string", "description": "The option you recommend, exactly as in options. A recommendation never grants permission."},
                },
                "required": ["question"],
            },
        },
    ])
}

/// The main agent's tools: phase 1's, those that run workers, and the settings tools.
pub fn thread_tools() -> Value {
    let mut all = tools();
    let more = json!([
        {
            "name": "propose_plan",
            "description": "Show Lucas your plan on a card before the work starts, and wait for his answer. The steps also become your task list. At trust Ask me (and unless gate.planFirst is off) only readers can be delegated before he approves; at Auto and Full the plan is welcome but not required. \"Run it\" approves; rejection or dismissal means hold. Revise only when Lucas requests changes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "summary": {"type": "string", "description": "One sentence on what you will do, in plain words."},
                    "steps": {"type": "array", "items": {"type": "string"}, "description": "The steps in order, each short and plain, naming who does it when a worker does (such as \"Builder (Codex): fix the form and add a test\")."},
                },
                "required": ["summary", "steps"],
            },
        },
        {
            "name": "delegate",
            "description": "Start a worker for one task and get its id at once. The worker gets the beta's worker.md and its role's file before your brief. Roles: reader, builder, verifier, reviewer, judge.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "role": {"type": "string", "enum": ["reader", "builder", "verifier", "reviewer", "judge"]},
                    "provider": {"type": "string", "description": "Optional provider ID for this task only. The project allowlist and thread overrides still apply. Omit for automatic routing."},
                    "brief": {"type": "string", "description": "The whole task: files, target shape, the check that decides done."},
                    "title": {"type": "string", "description": "What the worker does, in a few plain words Lucas understands without the code, such as \"Fix the form and add a test\" or \"Review the fix\". Shown in the thread."},
                    "group": {"type": "string", "description": "The issue or plan unit this task belongs to, such as \"#43 Address picker in checkout\". Tasks with the same group show together; leave it out for a single task."},
                    "model": {"type": "string", "description": "A model for this worker, over the role's setting. Only the models Lucas keeps for the role's provider are allowed; leave it out to use the role's."},
                },
                "required": ["role", "brief"],
            },
        },
        {
            "name": "wait_workers",
            "description": "Wait for workers to finish, for a limited time, and get each one's state, report, changed files and usage. Call it again for workers still running.",
            "inputSchema": {
                "type": "object",
                "properties": {"ids": {"type": "array", "items": {"type": "string"}}},
                "required": ["ids"],
            },
        },
        {
            "name": "accept_worker",
            "description": "Apply a finished builder's changes to the project's working tree. Refused when the project changed one of those files meanwhile.",
            "inputSchema": {
                "type": "object",
                "properties": {"id": {"type": "string"}},
                "required": ["id"],
            },
        },
        {
            "name": "run_check",
            "description": "Run one of the project's named checks (checks.commands in settings). Its output is saved in the run's evidence folder; you get the exit code and the last lines. A long check answers that it still runs; call again with the same name to keep waiting.",
            "inputSchema": {
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
            },
        },
        {
            "name": "stop_worker",
            "description": "Stop a worker's turn and its process.",
            "inputSchema": {
                "type": "object",
                "properties": {"id": {"type": "string"}},
                "required": ["id"],
            },
        },
        {
            "name": "read_preferences",
            "description": "Lucas's preferences in his own words (preferences.md): how he wants work split between roles, providers and models.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "write_preferences",
            "description": "Replace Lucas's preferences with a new text, only when he asks you to help write or change them. Show him the text in your reply; he can edit it under Settings → Preferences.",
            "inputSchema": {
                "type": "object",
                "properties": {"text": {"type": "string", "description": "The whole new text, in Lucas's words and plain language."}},
                "required": ["text"],
            },
        },
        {
            "name": "show_html",
            "description": "Render HTML, charts or diagrams directly in the thread via html or path. Prefer inline html for a standalone visual. Use a file only if requested. Files and complete documents retain browser styling. Use an HTML fragment or include <meta name=harness-theme> for the Harness theme, transparent fluid layout, inherited fonts and CSS variables --foreground, --muted-foreground, --border, --primary and --chart-1 through --chart-6. Harness provides the frame and adjusts height to fit. Avoid fixed heights and internal scrolling. Load render://lib/chart.js for offline charts and redraw on harness-theme. Label units and give conclusions in text. For a flow without requested HTML you may instead reply with a fenced diagram block containing JSON like {\"title\":\"Flow\",\"nodes\":[{\"id\":\"a\",\"label\":\"Read\"},{\"id\":\"b\",\"label\":\"Save\"}],\"edges\":[\"a -> b\"]}.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "minLength": 1},
                    "html": {"type": "string"},
                    "path": {"type": "string"},
                    "height": {"type": "integer", "minimum": 80}
                },
                "required": ["title"],
                "oneOf": [{"required": ["html"]}, {"required": ["path"]}],
                "additionalProperties": false
            },
        },
        {
            "name": "show_media",
            "description": "Show Lucas images, videos, folders of images or files in the thread, under your message: screenshots you took, renders, charts, logs. He sees them inline at once; a link or a file:// URL alone does not show them. Use it whenever you made or found something he should look at.",
            "inputSchema": {
                "type": "object",
                "properties": {"paths": {"type": "array", "items": {"type": "string"}, "description": "Absolute paths, or paths relative to the project."}},
                "required": ["paths"],
            },
        },
        {
            "name": "set_title",
            "description": "Name this thread in Lucas's sidebar: a few plain words for the goal, verb first, such as \"Fix lost postcode in the address form\". Call it once you understand the work, and again only if the goal changes.",
            "inputSchema": {
                "type": "object",
                "properties": {"title": {"type": "string", "description": "Three to seven words, sentence case, no ids or paths."}},
                "required": ["title"],
            },
        },
        {
            "name": "read_thread",
            "description": "Read this thread's earlier messages in full: Lucas's, the main agent's and finished workers' reports, numbered from 1 as in the thread you were handed. Use it when a message you need was left out or cut.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "from": {"type": "integer", "minimum": 1, "description": "The first message number; 1 when left out."},
                    "to": {"type": "integer", "minimum": 1, "description": "The last message number; the latest when left out."},
                },
            },
        },
        {
            "name": "read_settings",
            "description": "The thread's settings as Harness uses them, which keys come from the project's .harness/settings.json, and where both files are.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "change_setting",
            "description": "Change one Harness setting. Harness checks the value, writes it, logs it with your reason, and Lucas can undo it from the thread. The thread uses it from its next turn; new workers from their next delegate. Provider connections and the keys in settings.lockedKeys cannot be changed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "key": {"type": "string", "description": "A dotted path such as roles.builder.provider."},
                    "value": {"description": "The new value as JSON; null removes the key so the default or the global value applies."},
                    "reason": {"type": "string", "description": "Why, for the settings log."},
                    "scope": {"type": "string", "enum": ["global", "project"], "description": "global is ~/.harness/settings.json (the default); project is the thread's .harness/settings.json."},
                },
                "required": ["key", "value", "reason"],
            },
        },
    ]);
    if let (Some(all), Some(more)) = (all.as_array_mut(), more.as_array()) {
        all.extend(more.iter().cloned());
    }
    all
}

/// Workers post questions to the main conversation without waiting for an answer.
pub fn worker_tools() -> Value {
    let all = tools();
    Value::Array(
        all.as_array()
            .into_iter()
            .flatten()
            .filter(|tool| tool["name"] == "read_playbook" || tool["name"] == "ask_user")
            .cloned()
            .map(|mut tool| {
                if tool["name"] == "ask_user" {
                    tool["description"] = json!("Post a blocking choice to the main conversation. The coordinator receives the answer. Continue independent work and report what still depends on the decision.");
                }
                tool
            })
            .collect(),
    )
}

/// Reads `path` under `root` (the beta's `skills/work/`). Absolute paths and paths that leave
/// the folder, through `..` or a link, are refused.
pub fn read_playbook(root: &Path, path: &str) -> Result<String, String> {
    let relative = Path::new(path);
    let plain = relative
        .components()
        .all(|component| matches!(component, Component::Normal(_) | Component::CurDir));
    if path.is_empty() || !plain {
        return Err(format!(
            "`{path}` is not a path under skills/work/; give one like `playbooks/investigation.md`"
        ));
    }
    let root = root.canonicalize().map_err(|error| {
        format!(
            "the work skill folder {} is missing: {error}",
            root.display()
        )
    })?;
    let full: PathBuf = root
        .join(relative)
        .canonicalize()
        .map_err(|_| format!("no file `{path}` under skills/work/"))?;
    if !full.starts_with(&root) {
        return Err(format!("`{path}` leads outside skills/work/"));
    }
    std::fs::read_to_string(&full).map_err(|error| format!("could not read `{path}`: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    struct Echo;

    impl ToolHandler for Echo {
        fn call(&self, tool: &str, arguments: Value) -> ToolFuture {
            let text = format!("{tool} {arguments}");
            Box::pin(async move { ToolOutcome::ok(text) })
        }
    }

    /// A bare HTTP/1.1 client, so the test sees exactly what goes over the wire.
    fn post(url: &str, token: Option<&str>, body: &Value) -> (u16, String) {
        let address = url
            .strip_prefix("http://")
            .and_then(|rest| rest.strip_suffix("/mcp"))
            .unwrap()
            .to_owned();
        let body = body.to_string();
        let auth = token
            .map(|token| format!("Authorization: Bearer {token}\r\n"))
            .unwrap_or_default();
        let request = format!(
            "POST /mcp HTTP/1.1\r\nHost: {address}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let mut stream = std::net::TcpStream::connect(&address).unwrap();
        stream.write_all(request.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        let status = response[9..12].parse().unwrap();
        let body = response
            .split_once("\r\n\r\n")
            .map(|(_, body)| body.to_owned())
            .unwrap_or_default();
        (status, body)
    }

    async fn call(url: String, token: Option<String>, body: Value) -> (u16, String) {
        tokio::task::spawn_blocking(move || post(&url, token.as_deref(), &body))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn only_a_registered_token_reaches_the_tools() {
        let server = McpServer::start(&McpSettings::default()).await.unwrap();
        let session = server.register(Arc::new(Echo)).unwrap();
        let url = server.url();
        let list = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"});

        let (status, _) = call(url.clone(), None, list.clone()).await;
        assert_eq!(status, 401);
        let (status, _) = call(url.clone(), Some("not-a-token".into()), list.clone()).await;
        assert_eq!(status, 401);

        let token = Some(session.token.clone());
        let init = json!({"jsonrpc": "2.0", "id": 0, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}});
        let (status, body) = call(url.clone(), token.clone(), init).await;
        assert_eq!(status, 200);
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["result"]["protocolVersion"], "2025-03-26");

        let notice = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
        assert_eq!(call(url.clone(), token.clone(), notice).await.0, 202);

        let (_, body) = call(url.clone(), token.clone(), list).await;
        let body: Value = serde_json::from_str(&body).unwrap();
        let names: Vec<&str> = body["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, TOOL_NAMES);

        let status_call = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": "gate_status", "arguments": {}}});
        let (_, body) = call(url.clone(), token.clone(), status_call.clone()).await;
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["result"]["content"][0]["text"], "gate_status {}");
        assert_eq!(body["result"]["isError"], false);

        server.unregister(&session);
        assert_eq!(call(url, token, status_call).await.0, 401);
    }

    #[tokio::test]
    async fn a_foreign_origin_is_refused() {
        let server = McpServer::start(&McpSettings::default()).await.unwrap();
        let session = server.register(Arc::new(Echo)).unwrap();
        let address = server.url().replace("http://", "").replace("/mcp", "");
        let token = session.token.clone();
        let status = tokio::task::spawn_blocking(move || {
            let body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
            let request = format!(
                "POST /mcp HTTP/1.1\r\nHost: {address}\r\nOrigin: https://evil.example\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let mut stream = std::net::TcpStream::connect(&address).unwrap();
            stream.write_all(request.as_bytes()).unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).unwrap();
            response[9..12].to_owned()
        })
        .await
        .unwrap();
        assert_eq!(status, "403");
    }

    #[test]
    fn read_playbook_stays_inside_the_work_skill() {
        let checkout = tempfile::tempdir().unwrap();
        let work = checkout.path().join("skills").join("work");
        std::fs::create_dir_all(work.join("playbooks")).unwrap();
        std::fs::write(
            work.join("playbooks").join("investigation.md"),
            "# Investigation",
        )
        .unwrap();
        std::fs::write(checkout.path().join("secret.txt"), "outside").unwrap();

        assert_eq!(
            read_playbook(&work, "playbooks/investigation.md").unwrap(),
            "# Investigation"
        );
        assert!(read_playbook(&work, "../../secret.txt").is_err());
        assert!(read_playbook(&work, "playbooks/../../../secret.txt").is_err());
        let absolute = checkout.path().join("secret.txt");
        assert!(read_playbook(&work, &absolute.display().to_string()).is_err());
        assert!(read_playbook(&work, "").is_err());
        assert!(read_playbook(&work, "playbooks/missing.md").is_err());
    }
}
