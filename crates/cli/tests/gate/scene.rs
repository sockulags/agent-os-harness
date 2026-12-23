use super::*;

/// Answers cards from a script, and remembers the questions.
#[derive(Default)]
pub(super) struct ScriptedAsker {
    pub(super) answers: Mutex<VecDeque<String>>,
    pub(super) asked: Mutex<Vec<String>>,
}

impl Asker for ScriptedAsker {
    fn ask(&self, question: String, _options: Vec<String>) -> AskFuture {
        self.asked.lock().unwrap().push(question);
        // Unscripted cards are allowed, so the run-rule scenes at trust Ask me read plainly.
        let answer = self
            .answers
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| "Allow".to_owned());
        Box::pin(async move { answer })
    }
}

pub(super) struct Scene {
    _home: tempfile::TempDir,
    pub(super) project: PathBuf,
    pub(super) thread: Arc<Mutex<Thread>>,
    pub(super) hub: RunHub,
    pub(super) asker: Arc<ScriptedAsker>,
    pub(super) agent: AgentConnection,
    events: mpsc::UnboundedReceiver<AgentEvent>,
    session: acp::SessionId,
    _mcp: McpServer,
    _mcp_session: McpSession,
}

pub(super) fn git(project: &Path, args: &[&str]) {
    let status = Command::new("git")
        .arg("-C")
        .arg(project)
        .args(["-c", "user.name=t", "-c", "user.email=t@example.test"])
        .args(args)
        .status()
        .unwrap();
    assert!(status.success(), "git {args:?}");
}

impl Scene {
    /// Spec 72: the beta's run rules hold at trust Ask me only.
    pub(super) async fn new() -> Self {
        Self::with_trust(Trust::Ask).await
    }

    pub(super) async fn with_trust(trust: Trust) -> Self {
        let home = tempfile::tempdir().unwrap();
        let project = home.path().join("project");
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::write(project.join("src").join("lib.txt"), "one\n").unwrap();
        git(&project, &["init", "-q"]);
        git(&project, &["add", "."]);
        git(&project, &["commit", "-q", "-m", "start"]);

        let work = home.path().join("beta/skills/work");
        std::fs::create_dir_all(work.join("playbooks")).unwrap();
        std::fs::create_dir_all(work.join("tools")).unwrap();
        for tool in ["deslop", "no-comments"] {
            let path = work.join(format!("tools/{tool}.md"));
            std::fs::write(path, format!("# {tool}")).unwrap();
        }
        for stage in ["feature", "bug-fix", "investigation", "pause-safely"] {
            std::fs::write(
                work.join("playbooks").join(format!("{stage}.md")),
                format!("# {stage}"),
            )
            .unwrap();
        }

        let store = ThreadStore::new(home.path().join("threads"));
        let thread = Arc::new(Mutex::new(store.create("gate", "fake", None).unwrap()));
        let ledger = Arc::clone(&thread);
        let record = Arc::new(move |event: ThreadEvent| {
            ledger.lock().unwrap().append(event).unwrap();
        });
        let asker = Arc::new(ScriptedAsker::default());
        let gate = RunGate::open(RunConfig {
            project: project.clone(),
            work_skill: work,
            // These scenes test the rules for a main agent that does the work itself.
            settings: GateSettings {
                orchestrate_only: false,
                ..GateSettings::default()
            },
            trust,
            home: Default::default(),
        })
        .unwrap();
        let hub = RunHub::new(gate, record, asker.clone());

        let mcp = McpServer::start(&Default::default()).await.unwrap();
        let mcp_session = mcp.register(Arc::new(hub.clone())).unwrap();
        let definition = ProviderDefinition {
            id: "fake".into(),
            command: env!("CARGO_BIN_EXE_harness-fake-agent").into(),
            args: Vec::new(),
            env: Default::default(),
            login_hint: None,
        };
        let (events_tx, events) = mpsc::unbounded_channel();
        let agent = AgentConnection::spawn(&definition, Arc::new(hub.clone()), events_tx).unwrap();
        agent.initialize().await.unwrap();
        let session = agent
            .new_session(&project, vec![mcp.acp_server(&mcp_session)])
            .await
            .unwrap()
            .session_id;
        Self {
            _home: home,
            project,
            thread,
            hub,
            asker,
            agent,
            events,
            session,
            _mcp: mcp,
            _mcp_session: mcp_session,
        }
    }

    /// One turn. Plans in its updates reach the gate, as the session loop will pass them.
    pub(super) async fn say(&mut self, text: &str) -> String {
        self.agent.prompt(&self.session, text).await.unwrap();
        let mut reply = String::new();
        while let Ok(event) = self.events.try_recv() {
            match event.notification.update {
                acp::SessionUpdate::Plan(_) => {
                    self.hub.plan_written();
                }
                acp::SessionUpdate::AgentMessageChunk(chunk) => {
                    if let acp::ContentBlock::Text(text) = chunk.content {
                        reply.push_str(&text.text);
                    }
                }
                _ => {}
            }
        }
        reply
    }

    pub(super) async fn tool(&mut self, tool: &str, arguments: serde_json::Value) -> String {
        self.say(&format!(
            "Call the tool {tool} of the MCP server named harness with arguments {arguments}"
        ))
        .await
    }

    pub(super) fn file(&self, relative: &str) -> PathBuf {
        relative
            .split('/')
            .fold(self.project.clone(), |path, part| path.join(part))
    }

    /// The gate events in the ledger, as (rule, decision).
    pub(super) fn gate_log(&self) -> Vec<(String, Decision, String)> {
        self.thread
            .lock()
            .unwrap()
            .replay()
            .unwrap()
            .into_iter()
            .filter_map(|entry| match entry.event {
                ThreadEvent::Gate {
                    rule,
                    decision,
                    reason,
                    ..
                } => Some((rule, decision, reason)),
                _ => None,
            })
            .collect()
    }
}
