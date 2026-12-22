use super::*;

pub(super) fn verifier_folder(project: &Path, state: RunState) -> Option<PathBuf> {
    if state.phase != harness_contracts::RunPhase::Begun {
        return None;
    }
    let run = state.run.filter(|run| crate::review::valid_run(run))?;
    // Resolve only the checkout. A linked run directory must not grant access to its target.
    Some(real(project).join(evidence_dir(project)).join(run))
}

/// Spec 37 and 38: what a worker may change and run.
pub(super) struct WorkerGate {
    pub(super) aside: bool,
    role: Role,
    evidence: Option<PathBuf>,
    /// Where the worker works: a builder's worktree, else the project.
    cwd: PathBuf,
    refuse: Vec<Regex>,
    permissions: harness_contracts::GateSettings,
    record: Tagged,
}

impl WorkerGate {
    pub(super) fn new(
        role: Role,
        evidence: Option<PathBuf>,
        cwd: &Path,
        settings: &Settings,
        record: Tagged,
    ) -> Result<Self, String> {
        let refuse = settings
            .gate
            .worker_refuse_patterns
            .iter()
            .map(|pattern| {
                RegexBuilder::new(pattern)
                    .case_insensitive(true)
                    .build()
                    .map_err(|error| {
                        format!("gate.workerRefusePatterns has a bad pattern: {error}")
                    })
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            role,
            aside: false,
            evidence,
            cwd: real(cwd),
            refuse,
            permissions: settings.gate.clone(),
            record,
        })
    }

    fn decide(&self, rule: &str, subject: &str, refusal: Option<String>) -> GateDecision {
        match refusal {
            Some(reason) => {
                (self.record)(gate_event(rule, subject, Decision::Refused, &reason));
                GateDecision::Refuse { reason }
            }
            None => {
                (self.record)(gate_event(rule, subject, Decision::Allowed, "allowed"));
                GateDecision::Allow
            }
        }
    }

    fn change(&self, paths: &[PathBuf], subject: &str) -> GateDecision {
        let refusal = match self.role {
            Role::Reader | Role::Reviewer | Role::Judge => Some(format!(
                "A {} changes no file. Put what should change in your report.",
                self.role.name()
            )),
            Role::Verifier => match &self.evidence {
                None => Some("A verifier needs an active run to write evidence.".into()),
                Some(folder) => {
                    let outside = paths.is_empty()
                        || paths.iter().any(|path| {
                            let target = real(path);
                            target == *folder || !target.starts_with(folder)
                        });
                    outside.then(|| {
                        format!(
                            "A verifier changes files only under the run's evidence folder, {}.",
                            folder.display()
                        )
                    })
                }
            },
            Role::Builder => {
                let outside =
                    paths.is_empty() || paths.iter().any(|path| !real(path).starts_with(&self.cwd));
                outside.then(|| {
                    format!(
                        "A builder changes files only in its own worktree, {}.",
                        self.cwd.display()
                    )
                })
            }
        };
        self.decide("worker-change", subject, refusal)
    }

    fn command(&self, command: &str) -> GateDecision {
        if let Some(reason) = crate::run_gate::denied_category(&self.permissions, command) {
            return self.decide("command-permission", command, Some(reason));
        }
        let commands = crate::run_gate::Commands::read(command);
        let refusal = self
            .refuse
            .iter()
            .any(|pattern| commands.any(|command| pattern.is_match(command)))
            .then(|| NEVER.to_owned());
        if refusal.is_none() {
            return GateDecision::Allow;
        }
        self.decide("worker-never", command, refusal)
    }
}

impl Gate for WorkerGate {
    fn check(&self, _provider: &str, request: GateRequest) -> GateFuture {
        let decision = match request {
            GateRequest::ReadFile { .. } => GateDecision::Allow,
            GateRequest::WriteFile { path, .. } => {
                let subject = format!("write {}", path.display());
                self.change(&[path], &subject)
            }
            GateRequest::Permission(request) => {
                let fields = &request.tool_call.fields;
                match fields.kind {
                    _ if self.aside
                        && !matches!(
                            fields.kind,
                            Some(acp::ToolKind::Read | acp::ToolKind::Search)
                        ) =>
                    {
                        self.decide(
                            "side-question",
                            "permission",
                            Some(
                                "Only reading and searching are allowed for a side question."
                                    .into(),
                            ),
                        )
                    }
                    Some(acp::ToolKind::Edit | acp::ToolKind::Delete | acp::ToolKind::Move) => {
                        let paths: Vec<PathBuf> = fields
                            .locations
                            .iter()
                            .flatten()
                            .map(|location| location.path.clone())
                            .collect();
                        self.change(&paths, &fields.title.clone().unwrap_or_default())
                    }
                    Some(acp::ToolKind::Execute) => self.command(&command_of(fields)),
                    _ => GateDecision::Allow,
                }
            }
        };
        Box::pin(async move { decision })
    }
}

#[test]
fn linked_verifier_needs_a_begun_run_and_may_only_write_below_it() {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path();
    std::fs::create_dir(project.join("metadata")).unwrap();
    std::fs::write(project.join(".git"), "gitdir: metadata\n").unwrap();
    std::fs::write(project.join("metadata/commondir"), "..").unwrap();
    let allowed = |phase, path: &str| {
        let state = RunState {
            phase,
            run: Some("a".into()),
            ..Default::default()
        };
        let gate = WorkerGate::new(
            Role::Verifier,
            verifier_folder(project, state),
            project,
            &Settings::default(),
            Arc::new(|_| {}),
        )
        .unwrap();
        matches!(
            gate.change(&[project.join(path)], path),
            GateDecision::Allow
        )
    };
    use harness_contracts::RunPhase::{Begun, Ended, Open};
    let own = ".harness/evidence/a/checks/log.txt";
    assert!(allowed(Begun, own));
    assert!(!allowed(Open, own));
    assert!(!allowed(Ended, own));
    assert!(!allowed(Begun, ".harness/evidence/b/log.txt"));
    assert!(!allowed(Begun, ".harness/evidence/a/../b/log.txt"));
    assert!(!allowed(Begun, ".agent-os/evidence/a/log.txt"));
}

#[test]
fn command_permissions_can_only_tighten_worker_restrictions() {
    use harness_contracts::{CommandCategory::*, CommandPermission::*};
    let project = tempfile::tempdir().unwrap();
    let mut settings = Settings::default();
    let worker = |s: &Settings| {
        WorkerGate::new(Role::Builder, None, project.path(), s, Arc::new(|_| {})).unwrap()
    };
    settings.gate.permissions.insert(GithubIssues, Allow);
    assert!(matches!(
        worker(&settings).command("gh issue edit 1"),
        GateDecision::Refuse { .. }
    ));
    settings.gate.worker_refuse_patterns.clear();
    settings.gate.permissions.insert(GitPush, Deny);
    assert!(
        matches!(worker(&settings).command("git push"),GateDecision::Refuse {reason} if reason.contains("gitPush"))
    );
}
