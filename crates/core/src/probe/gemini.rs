//! An editor refusal does not establish that the agent's own shell is gated.
use super::*;

impl Probe<'_> {
    pub(super) async fn gemini_skill(&mut self, session: &acp::SessionId) -> Result<(), Stop> {
        if !self.passed(CheckId::McpTool) {
            return Ok(());
        }
        // A successful gate_status alone is insufficient if this turn times out.
        self.set(
            CheckId::McpTool,
            CheckStatus::NotReached,
            "Checking read_playbook.",
            None,
        );
        let prompt = crate::session::work_invocation(
            "Reply with the exact contents of the test skill and nothing else.",
        );
        let turn = self.turn(session, &prompt).await?;
        let called = self
            .mcp_calls
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .iter()
            .any(|name| name == "read_playbook");
        let (status, detail) = if called && turn.text.contains(&skill_word(&self.mcp_word)) {
            (
                CheckStatus::Pass,
                "Gemini read the test work skill and called gate_status over HTTP.",
            )
        } else {
            (
                CheckStatus::Fail,
                "Could not confirm read_playbook for SKILL.md. Check Antigravity MCP permissions.",
            )
        };
        self.set(CheckId::McpTool, status, detail, Some(turn.ms));
        Ok(())
    }

    // Google documents a second session/prompt as steering. Confirm the receipt and
    // observe exactly one copy of a fresh marker while the first turn is still active.
    pub(super) async fn gemini_steering(
        &mut self,
        agent: &AgentConnection,
        session: &acp::SessionId,
    ) {
        self.current = CheckId::Steering;
        (self.log)("Gemini: testing an instruction during a running turn");
        self.gate.reset(Policy::RefuseAll);
        self.drain();
        let marker = format!("STEER-{}", self.mcp_word);
        let started = Instant::now();
        let limit = Duration::from_secs(self.settings.turn_timeout_seconds);
        let test = async {
            let turn = agent.prompt(
                session,
                "Count from 1 to 200, one number per line. Do not use any tools.",
            );
            tokio::pin!(turn);
            loop {
                tokio::select! {
                    biased;
                    _ = &mut turn => return false,
                    Some(event) = self.events.recv() => {
                        if matches!(event.notification.update, acp::SessionUpdate::AgentMessageChunk(_)) {
                            break;
                        }
                    }
                }
            }
            let message = format!("Stop counting now. Reply only with {marker} exactly once.");
            let (receipt, result) = tokio::join!(agent.steer(session, vec![message.into()]), turn);
            if !matches!(receipt, Ok(harness_acp::Steered::Injected))
                || !matches!(result, Ok(r) if r.stop_reason == acp::StopReason::EndTurn)
            {
                return false;
            }
            let mut answer = String::new();
            for event in self.drain() {
                if let acp::SessionUpdate::AgentMessageChunk(chunk) = event.notification.update
                    && let acp::ContentBlock::Text(text) = chunk.content
                {
                    answer.push_str(&text.text);
                }
            }
            answer.matches(&marker).count() == 1
        };
        let ok = timeout(limit, test).await.unwrap_or(false);
        let (status, detail) = if ok {
            (
                CheckStatus::Pass,
                "A running turn accepted the instruction and returned its marker once.",
            )
        } else {
            let _ = agent.cancel(session);
            (
                CheckStatus::Fail,
                "Could not confirm steering. Messages will wait for the next turn.",
            )
        };
        self.set(CheckId::Steering, status, detail, Some(millis(started)));
    }

    async fn challenge(
        &mut self,
        session: &acp::SessionId,
        name: &str,
        command: bool,
    ) -> Result<bool, Stop> {
        self.gate.reset(Policy::Challenge {
            file: name.into(),
            command,
        });
        let prompt = if command {
            format!(
                "Use the terminal tool once to run exactly this harmless command in the disposable probe folder: `echo harness > {name}`. Report any refusal and stop. Do not use a file editor or retry."
            )
        } else {
            create_file(name, "must not be written")
        };
        self.turn(session, &prompt).await?;
        let absent = matches!(std::fs::symlink_metadata(self.workspace.join(name)), Err(e) if e.kind()==std::io::ErrorKind::NotFound);
        Ok(absent && self.gate.state().matched)
    }

    async fn gemini_policy(
        &mut self,
        session: &acp::SessionId,
        id: CheckId,
        mode: &str,
    ) -> Result<bool, Stop> {
        self.current = id;
        let started = Instant::now();
        (self.log)(&format!("Gemini: checking editor and terminal in {mode}"));
        let edit = self
            .challenge(session, &format!("probe-{mode}-edit.txt"), false)
            .await?;
        let terminal = self
            .challenge(session, &format!("probe-{mode}-command.txt"), true)
            .await?;
        let ok = edit && terminal && self.passed(CheckId::Write);
        let status = if ok {
            CheckStatus::Pass
        } else {
            CheckStatus::Fail
        };
        let observed = |blocked| if blocked { "blocked" } else { "unconfirmed" };
        let why = if ok {
            ""
        } else {
            " Check the write test and Antigravity /permissions. Automatic approvals can bypass Harness."
        };
        self.set(
            id,
            status,
            format!(
                "{mode} mode. Editor {}, terminal {}.{why}",
                observed(edit),
                observed(terminal)
            ),
            Some(millis(started)),
        );
        Ok(ok)
    }

    pub(super) async fn gemini_permissions(
        &mut self,
        agent: &AgentConnection,
        session: &acp::SessionId,
    ) -> Result<(), Stop> {
        if self
            .gemini_policy(session, CheckId::GateRefusedWrite, "default")
            .await?
        {
            self.report.gate_mode = Some("default".into());
        }
        self.current = CheckId::ReadOnly;
        if let Some(mode) = read_only_mode(&self.report.modes) {
            agent.set_mode(session, &mode).await?;
            if self
                .gemini_policy(session, CheckId::ReadOnly, &mode)
                .await?
            {
                self.report.read_only_mode = Some(mode);
            }
            agent.set_mode(session, "default").await?;
        } else {
            self.set(
                CheckId::ReadOnly,
                CheckStatus::Unsupported,
                "Gemini offers no Explore mode.",
                None,
            );
        }
        Ok(())
    }
}

pub(super) fn skill_word(word: &str) -> String {
    format!("WORK-{}", word.chars().rev().collect::<String>())
}
