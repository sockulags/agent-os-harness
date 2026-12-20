//! `run_check`: the repository's own checks, named in settings, run by Harness so their output
//! and exit code are evidence the agent did not write itself.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use harness_contracts::{CheckRun, ChecksSettings};
use tokio::sync::watch;

use crate::mcp::ToolOutcome;

struct Running {
    cancel: Arc<tokio::sync::Notify>,
    index: usize,
    done: watch::Receiver<bool>,
}

#[derive(Default)]
struct Inner {
    runs: Vec<CheckRun>,
    running: HashMap<String, Running>,
    /// Bumped when a user decision starts a new run, so a check from the old run cannot write into it.
    generation: u64,
    /// Log numbers never repeat, so a new run never truncates an old run's log.
    logs: usize,
}

impl Inner {
    fn finished(&mut self, generation: u64, index: usize, code: Option<i32>) {
        if self.generation != generation {
            return;
        }
        if let Some(run) = self.runs.get_mut(index) {
            run.exit_code = code;
        }
    }
}

/// One thread's checks in the current run. Clones share them.
#[derive(Clone)]
pub struct Checks {
    /// The checks and the longest wait; replaced when the settings change (spec 52).
    tuning: Arc<Mutex<(ChecksSettings, Duration)>>,
    project: PathBuf,
    inner: Arc<Mutex<Inner>>,
}

/// The platform's shell, so a check is written as it would be typed.
fn shell(
    name: &str,
    command: &str,
    thread: Option<&str>,
) -> std::io::Result<(tokio::process::Command, bool)> {
    use harness_acp::crab;
    let (program, flag) = if cfg!(windows) {
        ("cmd", "/C")
    } else {
        ("sh", "-c")
    };
    let mode = crab::mode()?;
    let managed = mode.checks();
    let mut shell = if managed {
        let mut wrapper = tokio::process::Command::new(crab::binary()?);
        wrapper.args([
            "exec",
            "--watch-stdin",
            "--label",
            &crab::owned_label(mode, "check", name, thread),
            "--",
            program,
        ]);
        wrapper
    } else {
        tokio::process::Command::new(program)
    };
    shell.args([flag, command]);
    harness_acp::no_window_async(&mut shell);
    Ok((shell, managed))
}

fn tail(path: &Path, lines: usize) -> String {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

impl Checks {
    /// `wait` is the longest one `run_check` call waits, as for workers.
    pub fn new(settings: ChecksSettings, project: PathBuf, wait: Duration) -> Self {
        Self {
            tuning: Arc::new(Mutex::new((settings, wait))),
            project,
            inner: Arc::default(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn tuning(&self) -> (ChecksSettings, Duration) {
        self.tuning
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// Spec 52: the next `run_check` uses these.
    pub fn set_settings(&self, settings: ChecksSettings, wait: Duration) {
        *self
            .tuning
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = (settings, wait);
    }

    /// Every check of the run, for `harness.json`.
    pub fn all(&self) -> Vec<CheckRun> {
        self.lock().runs.clone()
    }

    /// A check may outlive its MCP call. Let it finish before handing the
    /// project's files to the user.
    pub(crate) async fn drain(&self) {
        let checks = self
            .lock()
            .running
            .values()
            .map(|run| run.done.clone())
            .collect::<Vec<_>>();
        for mut done in checks {
            let _ = done.wait_for(|done| *done).await;
        }
    }

    pub(crate) fn cancel(&self) {
        for active in self.lock().running.values() {
            active.cancel.notify_one();
        }
    }

    /// Forgets the last run's checks.
    pub fn new_run(&self) {
        let mut inner = self.lock();
        inner.runs.clear();
        for active in inner.running.values() {
            active.cancel.notify_one();
        }
        inner.running.clear();
        inner.generation += 1;
    }

    pub(crate) async fn run_for_thread(
        &self,
        name: &str,
        hub: &crate::run_gate::RunHub,
        home: &Path,
        thread: &str,
        project: &Path,
    ) -> ToolOutcome {
        use crate::run_gate::evidence_dir;
        use harness_contracts::RunPhase;
        let state = hub.state();
        let evidence = if hub.work_skill().as_os_str().is_empty() {
            home.join("checks").join(thread)
        } else {
            project.join(evidence_dir(project))
        };
        let folder = match (&state.phase, &state.run) {
            (RunPhase::Begun, Some(run)) => evidence.join(run),
            // Spec 72: checks outside a run write to the checkout's evidence/checks/.
            _ if !hub.run_rules() => {
                let _ = std::fs::create_dir_all(&evidence);
                let ignore = evidence.join(".gitignore");
                if !ignore.exists() {
                    let _ = std::fs::write(&ignore, "*\n");
                }
                evidence
            }
            _ => {
                return ToolOutcome::refused(
                    "run_check saves its output in the run's evidence folder, so the run must have begun. Call begin_stage first.",
                );
            }
        };
        self.run_with_gate(name, &folder, Some(hub), Some(thread))
            .await
    }

    /// Spec 32: starts the named check, or keeps waiting for it when it runs already, and
    /// answers once it ends or the wait is up. The output goes to `evidence/checks/`.
    #[cfg(test)]
    pub(crate) async fn run(&self, name: &str, evidence: &Path) -> ToolOutcome {
        self.run_with_gate(name, evidence, None, None).await
    }

    async fn run_with_gate(
        &self,
        name: &str,
        evidence: &Path,
        hub: Option<&crate::run_gate::RunHub>,
        thread: Option<&str>,
    ) -> ToolOutcome {
        let (settings, wait) = self.tuning();
        let Some(command) = settings.commands.get(name).cloned() else {
            let known: Vec<&str> = settings.commands.keys().map(String::as_str).collect();
            return ToolOutcome::refused(if known.is_empty() {
                "no checks are set. The user names them in the project's .harness/settings.json under checks.commands.".to_owned()
            } else {
                format!(
                    "no check named `{name}`; the checks are {}",
                    known.join(", ")
                )
            });
        };
        let waiting = self
            .lock()
            .running
            .get(name)
            .map(|running| running.done.clone());
        let mut done = match waiting {
            Some(done) => done,
            None => {
                // Check the actual shell command once, never a later wait for the same check.
                if let Some(hub) = hub
                    && let harness_acp::GateDecision::Refuse { reason } =
                        hub.check_command(command.clone()).await
                {
                    return ToolOutcome::refused(reason);
                }
                match self.start(name, &command, evidence, thread) {
                    Ok(done) => done,
                    Err(reason) => return ToolOutcome::refused(reason),
                }
            }
        };
        let finished = tokio::time::timeout(wait, done.wait_for(|done| *done))
            .await
            .is_ok();
        let run = {
            let mut inner = self.lock();
            let index = inner
                .running
                .get(name)
                .filter(|running| running.done.same_channel(&done))
                .map(|running| running.index);
            if finished && index.is_some() {
                inner.running.remove(name);
            }
            index.and_then(|index| inner.runs.get(index).cloned())
        };
        let run = match run {
            Some(run) => run,
            None => return ToolOutcome::refused(format!("the check `{name}` was forgotten")),
        };
        if !finished {
            return ToolOutcome::ok(format!(
                "`{name}` is still running. Call run_check with the same name to keep waiting. Its output so far is in {}.",
                run.log
            ));
        }
        let lines = settings.tail_lines as usize;
        let text = format!(
            "`{name}` ({}) exited with {}. Full output: {}\n{}",
            run.command,
            run.exit_code
                .map_or_else(|| "no exit code".to_owned(), |code| code.to_string()),
            run.log,
            tail(&self.project.join(&run.log), lines)
        );
        if run.exit_code == Some(0) {
            ToolOutcome::ok(text)
        } else {
            ToolOutcome::refused(text)
        }
    }

    fn start(
        &self,
        name: &str,
        command: &str,
        evidence: &Path,
        thread: Option<&str>,
    ) -> Result<watch::Receiver<bool>, String> {
        let folder = evidence.join("checks");
        std::fs::create_dir_all(&folder)
            .map_err(|error| format!("could not create {}: {error}", folder.display()))?;
        let file_name: String = name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let mut inner = self.lock();
        if let Some(active) = inner.running.get(name) {
            return Ok(active.done.clone());
        }
        let (index, generation, path) = {
            let path = loop {
                inner.logs += 1;
                let path = folder.join(format!("{}-{file_name}.log", inner.logs));
                if !path.exists() {
                    break path;
                }
            };
            (inner.runs.len(), inner.generation, path)
        };
        let log = path
            .strip_prefix(&self.project)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        let out = std::fs::File::create(&path)
            .map_err(|error| format!("could not create {}: {error}", path.display()))?;
        let err = out
            .try_clone()
            .map_err(|error| format!("could not share {}: {error}", path.display()))?;
        let (mut process, managed) = shell(name, command, thread).map_err(|e| e.to_string())?;
        harness_acp::own_group(&mut process);
        let child = process
            .current_dir(&self.project)
            .stdin(if managed {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::from(out))
            .stderr(Stdio::from(err))
            .kill_on_drop(!managed)
            .spawn();
        let cancel = Arc::new(tokio::sync::Notify::new());
        let (sender, receiver) = watch::channel(false);
        {
            inner.runs.push(CheckRun {
                name: name.to_owned(),
                command: command.to_owned(),
                log,
                exit_code: None,
                started_at: crate::clock::now_utc(),
            });
            inner.running.insert(
                name.to_owned(),
                Running {
                    cancel: cancel.clone(),
                    index,
                    done: receiver.clone(),
                },
            );
        }
        drop(inner);
        let mut child = match child {
            Ok(child) => child,
            Err(error) => {
                let _ = std::fs::write(&path, format!("could not start the check: {error}\n"));
                let _ = sender.send(true);
                return Ok(receiver);
            }
        };
        // Child::wait closes stdin. Keep a separate lifetime pipe until
        // cancellation so CrabOS can reap the complete process tree.
        let lifetime = child.stdin.take();
        let inner = Arc::clone(&self.inner);
        tokio::spawn(async move {
            let code = tokio::select! {
                biased;
                status = child.wait() => status.ok().and_then(|status| status.code()),
                () = cancel.notified() => {
                    drop(lifetime);
                    if !managed || tokio::time::timeout(Duration::from_secs(8), child.wait()).await.is_err() {
                    if let Some(pid) = child.id() {
                        let _ = tokio::task::spawn_blocking(move || harness_acp::kill_group(pid)).await;
                    }
                    let _ = child.kill().await;
                    }
                    None
                }
            };
            inner
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .finished(generation, index, code);
            let _ = sender.send(true);
        });
        Ok(receiver)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn checks(project: &Path, wait: Duration) -> Checks {
        let mut settings = ChecksSettings::default();
        settings
            .commands
            .insert("pass".into(), "echo all good".into());
        settings
            .commands
            .insert("fail".into(), "echo broken && exit 3".into());
        settings.commands.insert(
            "slow".into(),
            if cfg!(windows) {
                "ping -n 30 127.0.0.1 > nul".into()
            } else {
                "sleep 30".into()
            },
        );
        settings.tail_lines = 5;
        Checks::new(settings, project.to_path_buf(), wait)
    }

    #[tokio::test]
    async fn a_check_saves_its_output_and_answers_with_its_exit_code() {
        let dir = tempfile::tempdir().unwrap();
        let evidence = dir.path().join(".agent-os").join("evidence").join("r1");
        let checks = checks(dir.path(), Duration::from_secs(60));

        let passed = checks.run("pass", &evidence).await;
        assert!(!passed.is_error, "{}", passed.text);
        assert!(passed.text.contains("exited with 0"), "{}", passed.text);
        assert!(passed.text.ends_with("all good"), "{}", passed.text);
        let failed = checks.run("fail", &evidence).await;
        assert!(failed.is_error);
        assert!(failed.text.contains("exited with 3"), "{}", failed.text);

        let runs = checks.all();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].log, ".agent-os/evidence/r1/checks/1-pass.log");
        assert_eq!(runs[1].exit_code, Some(3));
        assert!(
            std::fs::read_to_string(dir.path().join(&runs[1].log))
                .unwrap()
                .contains("broken")
        );

        let unknown = checks.run("lint", &evidence).await;
        assert!(unknown.is_error);
        assert!(
            unknown.text.contains("the checks are fail, pass, slow"),
            "{}",
            unknown.text
        );
    }

    #[tokio::test]
    async fn a_new_run_keeps_old_logs_and_ignores_old_exit_codes() {
        let dir = tempfile::tempdir().unwrap();
        let evidence = dir.path().join("evidence");
        let checks = checks(dir.path(), Duration::from_secs(60));
        checks.run("pass", &evidence).await;
        let old = checks.all()[0].log.clone();
        checks.new_run();
        let stale = checks.lock().generation - 1;
        checks.run("pass", &evidence).await;
        let new = checks.all()[0].log.clone();
        assert_ne!(old, new);
        assert!(
            std::fs::read_to_string(dir.path().join(&old))
                .unwrap()
                .contains("all good")
        );
        checks.lock().finished(stale, 0, Some(3));
        assert_eq!(checks.all()[0].exit_code, Some(0));
    }

    #[tokio::test]
    async fn a_long_check_answers_that_it_still_runs() {
        let dir = tempfile::tempdir().unwrap();
        let evidence = dir.path().join("evidence");
        let checks = checks(dir.path(), Duration::ZERO);
        let first = checks.run("slow", &evidence).await;
        assert!(first.text.contains("still running"), "{}", first.text);
        let again = checks.run("slow", &evidence).await;
        assert!(again.text.contains("still running"), "{}", again.text);
        assert_eq!(checks.all().len(), 1, "asking again waits for the same run");
        checks.cancel();
        checks.drain().await;
        assert_eq!(checks.all()[0].exit_code, None);
    }
}
