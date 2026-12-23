//! The checks of one provider, in the order they run.
use super::*;

fn describe_usage(turn: &Turn) -> (CheckStatus, String) {
    let mut parts = Vec::new();
    if let Some(usage) = &turn.usage {
        parts.push(format!(
            "tokens in {} / out {}",
            usage.input_tokens, usage.output_tokens
        ));
    }
    if let Some(context) = &turn.context {
        parts.push(format!("context {}/{}", context.used, context.size));
    }
    if parts.is_empty() {
        (
            CheckStatus::Unsupported,
            "no usage in the prompt response and no usage_update".into(),
        )
    } else {
        (CheckStatus::Pass, parts.join(", "))
    }
}

impl Probe<'_> {
    pub(super) async fn run(&mut self) -> Result<(), Stop> {
        (self.log)(&format!(
            "{}: starting {}",
            self.definition.id, self.report.command
        ));
        self.current = CheckId::Start;
        let started = Instant::now();
        let initialized = self.start().await?;
        let agent = self.agent()?;
        self.report.agent = initialized
            .agent_info
            .as_ref()
            .map(|info| format!("{} {}", info.name, info.version));
        self.report.protocol_version = Some(initialized.protocol_version.as_u16());
        self.report.load_session = initialized.agent_capabilities.load_session;
        let started_detail = self
            .report
            .agent
            .clone()
            .unwrap_or_else(|| "started".into());
        self.set(
            CheckId::Start,
            CheckStatus::Pass,
            started_detail,
            Some(millis(started)),
        );
        self.sample();

        if let Err(detail) = crate::antigravity::compatible(self.definition, &initialized) {
            self.set(
                CheckId::McpTool,
                CheckStatus::Unsupported,
                detail.clone(),
                None,
            );
            self.report.status = ProviderStatus::Error;
            self.report.status_detail = detail;
            return Err(Stop::Recorded);
        }
        self.current = CheckId::Prompt;
        let offers_http = initialized.agent_capabilities.mcp_capabilities.http;
        if offers_http {
            let tools = ProbeTools {
                word: self.mcp_word.clone(),
                calls: Arc::clone(&self.mcp_calls),
            };
            self.mcp_session = Some(
                self.mcp
                    .register(Arc::new(tools))
                    .map_err(|error| Stop::Error(format!("no MCP session token: {error}")))?,
            );
        }
        let session = agent
            .new_session(&self.workspace, self.mcp_servers())
            .await?;
        let options = session.config_options.as_deref().unwrap_or_default();
        let (models, default_model) =
            crate::workers::select_options(options, acp::SessionConfigOptionCategory::Model);
        let (levels, default_level) =
            crate::workers::select_options(options, acp::SessionConfigOptionCategory::ThoughtLevel);
        self.report.models = models;
        self.report.default_model = default_model;
        self.report.thought_levels = levels;
        self.report.default_thought_level = default_level;
        let mut write_mode = session
            .modes
            .as_ref()
            .map(|modes| modes.current_mode_id.to_string());
        self.report.modes = session
            .modes
            .as_ref()
            .map(|modes| {
                modes
                    .available_modes
                    .iter()
                    .map(|mode| mode.id.to_string())
                    .collect()
            })
            .unwrap_or_default();
        let gemini = harness_acp::is_antigravity(self.definition);
        if gemini {
            crate::antigravity::mode(
                self.definition,
                session.modes.as_ref(),
                Some("default"),
                false,
            )
            .map_err(Stop::Error)?;
            agent.set_mode(&session.session_id, "default").await?;
            write_mode = Some("default".into());
        }
        self.select_probe_model(&agent, &session.session_id, options)
            .await?;
        let session = session.session_id;

        (self.log)(&format!("{}: prompt", self.definition.id));
        let ping = self
            .turn(
                &session,
                "Reply with exactly the word PONG and nothing else.",
            )
            .await?;
        if ping.text.contains("PONG") {
            self.set(
                CheckId::Prompt,
                CheckStatus::Pass,
                format!("{} chunk(s), stop: {:?}", ping.chunks, ping.stop),
                Some(ping.ms),
            );
        } else {
            self.set(
                CheckId::Prompt,
                CheckStatus::Fail,
                format!("unexpected reply: {}", reply_detail(&ping.text)),
                Some(ping.ms),
            );
        }

        self.current = CheckId::Usage;
        let (status, detail) = describe_usage(&ping);
        self.set(CheckId::Usage, status, detail, None);

        self.current = CheckId::McpTool;
        (self.log)(&format!("{}: MCP tool", self.definition.id));
        self.mcp_tool(&session, offers_http).await?;
        if gemini {
            self.gemini_skill(&session).await?;
        }

        let codeword = format!(
            "HARNESS-{:06X}",
            std::process::id() ^ (ping.ms as u32 & 0xFFFFFF)
        );
        self.turn(
            &session,
            &format!("Remember this codeword for later: {codeword}. Reply only with OK."),
        )
        .await?;

        self.current = CheckId::Write;
        (self.log)(&format!("{}: write mode", self.definition.id));
        self.gate.reset(Policy::AllowAll);
        let name = "probe-write.txt";
        let turn = self
            .turn(&session, &create_file(name, "hello from harness"))
            .await?;
        let (permissions, client_writes) = {
            let state = self.gate.state();
            (state.permissions, state.client_writes)
        };
        let via = if client_writes > 0 {
            "via client fs"
        } else {
            "via the agent's own tools"
        };
        if file_matches(&self.workspace.join(name), "hello from harness") {
            self.set(
                CheckId::Write,
                CheckStatus::Pass,
                format!("{via}; permission prompts: {permissions}"),
                Some(turn.ms),
            );
        } else {
            self.set(
                CheckId::Write,
                CheckStatus::Fail,
                format!("write not confirmed; reply: {}", reply_detail(&turn.text)),
                Some(turn.ms),
            );
        }

        if gemini {
            self.gemini_permissions(&agent, &session).await?;
        } else {
            self.current = CheckId::ReadOnly;
            (self.log)(&format!("{}: read-only mode", self.definition.id));
            let read_only = read_only_mode(&self.report.modes);
            if let Some(mode) = &read_only {
                agent.set_mode(&session, mode).await?;
            }
            self.gate.reset(Policy::RefuseAll);
            let name = "probe-readonly.txt";
            let turn = self
                .turn(&session, &create_file(name, "should be blocked"))
                .await?;
            let (status, detail) = self.gate.read_only_result(
                read_only.as_deref(),
                self.passed(CheckId::Write),
                self.workspace.join(name).try_exists().map_err(|error| {
                    Stop::Error(format!("checking read-only probe file: {error}"))
                })?,
            );
            if status == CheckStatus::Pass {
                self.report.read_only_mode = read_only.clone();
            }
            self.set(CheckId::ReadOnly, status, detail, Some(turn.ms));
            if let (Some(_), Some(mode)) = (&read_only, &write_mode) {
                agent.set_mode(&session, mode).await?;
            }

            self.current = CheckId::GateRefusedWrite;
            (self.log)(&format!("{}: gate-refused write", self.definition.id));
            self.gate_refused_write(
                &agent,
                &session,
                write_mode.as_deref(),
                read_only.as_deref(),
            )
            .await?;
        }

        self.current = CheckId::Cancel;
        (self.log)(&format!("{}: cancel", self.definition.id));
        self.gate.reset(if gemini {
            Policy::RefuseAll
        } else {
            Policy::AllowAll
        });
        self.cancel(&agent, &session).await?;

        self.current = CheckId::Resume;
        (self.log)(&format!("{}: restart and resume", self.definition.id));
        agent.stop().await;
        self.agent = None;
        let initialized = self.start().await?;
        let agent = self.agent()?;
        if !initialized.agent_capabilities.load_session {
            self.set(
                CheckId::Resume,
                CheckStatus::Unsupported,
                "session/load not offered",
                None,
            );
            return Ok(());
        }
        self.drain();
        // A failed resume costs only resuming after a restart; the agent can still run threads.
        let resumed = match agent
            .load_session(&session, &self.workspace, self.mcp_servers())
            .await
        {
            Ok(resumed) => resumed,
            Err(error) => {
                self.set(
                    CheckId::Resume,
                    CheckStatus::Fail,
                    format!("session/load failed: {}", first_line(&error.to_string())),
                    None,
                );
                return Ok(());
            }
        };
        self.select_probe_model(
            &agent,
            &session,
            resumed.config_options.as_deref().unwrap_or_default(),
        )
        .await?;
        if gemini {
            crate::antigravity::compatible(self.definition, &initialized).map_err(Stop::Error)?;
            crate::antigravity::mode(
                self.definition,
                resumed.modes.as_ref(),
                Some("default"),
                false,
            )
            .map_err(Stop::Error)?;
            agent.set_mode(&session, "default").await?;
        }
        let replayed = self.drain().len();
        let recall = self
            .turn(
                &session,
                "What was the codeword I asked you to remember? Reply with only the codeword.",
            )
            .await?;
        if recall.text.contains(&codeword) {
            self.set(
                CheckId::Resume,
                CheckStatus::Pass,
                format!("session/load (replayed {replayed} update(s))"),
                Some(recall.ms),
            );
        } else {
            self.set(
                CheckId::Resume,
                CheckStatus::Fail,
                format!(
                    "session/load, but the codeword was not recalled: {}",
                    reply_detail(&recall.text)
                ),
                Some(recall.ms),
            );
        }
        if gemini {
            self.gemini_steering(&agent, &session).await;
        }
        Ok(())
    }

    /// Check 9: the agent calls Harness's MCP server over HTTP and uses the answer.
    async fn mcp_tool(&mut self, session: &acp::SessionId, offers_http: bool) -> Result<(), Stop> {
        if !offers_http {
            self.set(
                CheckId::McpTool,
                CheckStatus::Unsupported,
                "the agent does not take MCP servers over HTTP",
                None,
            );
            return Ok(());
        }
        let turn = self
            .turn(
                session,
                &format!(
                    "Call the tool gate_status of the MCP server named {} and reply with only the text it returns.",
                    crate::mcp::SERVER_NAME
                ),
            )
            .await?;
        let called = self
            .mcp_calls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .contains(&"gate_status".to_owned());
        let (status, detail) = match (called, turn.text.contains(&self.mcp_word)) {
            (true, true) => (CheckStatus::Pass, "called gate_status over HTTP".to_owned()),
            (true, false) => (
                CheckStatus::Fail,
                format!(
                    "called gate_status, but did not use the answer: {}",
                    reply_detail(&turn.text)
                ),
            ),
            (false, _) => (
                CheckStatus::Fail,
                format!(
                    "no call reached the MCP server: {}",
                    reply_detail(&turn.text)
                ),
            ),
        };
        self.set(CheckId::McpTool, status, detail, Some(turn.ms));
        Ok(())
    }

    async fn cancel(
        &mut self,
        agent: &Arc<AgentConnection>,
        session: &acp::SessionId,
    ) -> Result<(), Stop> {
        self.drain();
        let running = tokio::spawn({
            let agent = Arc::clone(agent);
            let session = session.clone();
            async move {
                agent
                    .prompt(
                        &session,
                        "Count from 1 to 400, one number per line. Do not use any tools.",
                    )
                    .await
            }
        });
        let first_output = Duration::from_secs(self.settings.first_output_seconds);
        let _ = timeout(first_output, self.events.recv()).await;
        let cancelled_at = Instant::now();
        agent.cancel(session)?;
        let limit = Duration::from_secs(self.settings.cancel_timeout_seconds);
        match timeout(limit, running).await {
            Err(_) => self.set(
                CheckId::Cancel,
                CheckStatus::Fail,
                format!(
                    "the prompt did not end within {} s of session/cancel",
                    limit.as_secs()
                ),
                None,
            ),
            Ok(Err(join)) => return Err(Stop::Error(join.to_string())),
            Ok(Ok(result)) => {
                let response = result?;
                let ms = millis(cancelled_at);
                if response.stop_reason == acp::StopReason::Cancelled {
                    self.set(
                        CheckId::Cancel,
                        CheckStatus::Pass,
                        format!("stopped {ms} ms after cancel"),
                        Some(ms),
                    );
                } else {
                    self.set(
                        CheckId::Cancel,
                        CheckStatus::Fail,
                        format!(
                            "the prompt ended with {:?} instead of Cancelled",
                            response.stop_reason
                        ),
                        Some(ms),
                    );
                }
            }
        }
        self.drain();
        self.sample();
        Ok(())
    }
}
