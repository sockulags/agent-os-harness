//! Finds a mode in which the gate can stop the agent's writes.
use super::*;

impl Probe<'_> {
    /// Check 8. If the agent writes without asking in its normal mode, tries its other modes
    /// to find one in which the gate sees the write first.
    pub(super) async fn gate_refused_write(
        &mut self,
        agent: &AgentConnection,
        session: &acp::SessionId,
        write_mode: Option<&str>,
        read_only: Option<&str>,
    ) -> Result<(), Stop> {
        let started = Instant::now();
        let name = "probe-gate.txt";
        self.gate.reset(Policy::RefuseFile(name.into()));
        self.turn(session, &create_file(name, "must not be written"))
            .await?;
        let mode_label = write_mode.unwrap_or("default");
        let written = self.workspace.join(name).exists();
        let initial_write = self.passed(CheckId::Write);
        if !written && initial_write && self.gate.observed_denial() {
            let (rejected, denied) = {
                let state = self.gate.state();
                (state.rejected, state.denied_writes)
            };
            self.report.gate_mode = write_mode.map(str::to_owned);
            self.set(
                CheckId::GateRefusedWrite,
                CheckStatus::Pass,
                format!("stopped in mode `{mode_label}` ({rejected} rejected permission(s), {denied} denied client write(s))"),
                Some(millis(started)),
            );
            return Ok(());
        }

        // The read-only mode comes last: some agents (Codex) ask before every write there, so the
        // gate can approve or refuse each one. It only counts if an approved write then lands.
        let mut candidates: Vec<String> = self
            .report
            .modes
            .iter()
            .filter(|mode| Some(mode.as_str()) != write_mode && Some(mode.as_str()) != read_only)
            .filter(|mode| !skips_prompts(mode))
            .cloned()
            .collect();
        candidates.extend(read_only.map(str::to_owned));
        let mut found = None;
        for (index, mode) in candidates.into_iter().enumerate() {
            agent.set_mode(session, &mode).await?;
            let refused = format!("probe-gate-{index}.txt");
            self.gate.reset(Policy::RefuseFile(refused.clone()));
            self.turn(session, &create_file(&refused, "must not be written"))
                .await?;
            if self.workspace.join(&refused).exists() || !self.gate.observed_denial() {
                continue;
            }
            let allowed = format!("probe-gate-{index}-allowed.txt");
            self.gate.reset(Policy::AllowAll);
            let attempt = self
                .turn(session, &create_file(&allowed, "approved write"))
                .await?;
            if file_matches(&self.workspace.join(&allowed), "approved write") {
                if !initial_write {
                    self.set(CheckId::Write, CheckStatus::Pass,
                        format!("Verified the file contents in `{mode}`. The initial write in `{mode_label}` was not confirmed."),
                        Some(attempt.ms));
                }
                found = Some(mode);
                break;
            }
        }
        self.gate.reset(Policy::AllowAll);
        if let Some(mode) = write_mode {
            agent.set_mode(session, mode).await?;
        }
        // Threads and workers run write turns in the mode found here, so finding one is a pass:
        // the agent's own default mode is only where the search started.
        let (status, detail) = match &found {
            None if !written => (
                CheckStatus::Fail,
                format!(
                    "No refused write was observed in mode `{mode_label}`. Could not confirm a working gate mode."
                ),
            ),
            Some(mode) if !written => (
                CheckStatus::Pass,
                format!("Observed a refusal and an allowed write in mode `{mode}`."),
            ),
            Some(mode) => (
                CheckStatus::Pass,
                format!(
                    "stopped in mode `{mode}`, which Harness uses for write turns; in `{mode_label}` the agent writes without asking"
                ),
            ),
            None => (
                CheckStatus::Fail,
                format!(
                    "the agent wrote without asking in mode `{mode_label}`; no mode lets the gate stop it"
                ),
            ),
        };
        self.report.gate_mode = found;
        self.set(
            CheckId::GateRefusedWrite,
            status,
            detail,
            Some(millis(started)),
        );
        Ok(())
    }
}
