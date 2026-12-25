//! The MCP tools a thread's main agent gets, and its access to settings and older messages.
use super::*;

/// The main agent's MCP tools: the gate's, and those that run workers.
pub(super) struct ThreadTools {
    pub(super) skills: crate::skills::tools::SkillTools,
    pub(super) hub: RunHub,
    pub(super) workers: Workers,
    pub(super) checks: Checks,
    pub(super) project: PathBuf,
    pub(super) settings: SettingsAccess,
}

/// What the settings tools need: where the files are and whose thread asks.
#[derive(Clone)]
pub(super) struct SettingsAccess {
    pub(super) home: PathBuf,
    /// The thread's project, when it has one; a scratch folder has no settings file.
    pub(super) project: Option<PathBuf>,
    pub(super) thread: String,
}

impl SettingsAccess {
    /// The user's preferences.md: the main agent reads it, and writes it when the user asks it to.
    fn preferences(&self, tool: &str, arguments: &Value) -> ToolOutcome {
        let current = crate::preferences::read(&self.home);
        if tool == "read_preferences" {
            return ToolOutcome::ok(if current.trim().is_empty() {
                "The user has no preferences written yet.".to_owned()
            } else {
                current
            });
        }
        let Some(text) = arguments["text"].as_str() else {
            return ToolOutcome::refused("write_preferences needs the whole new text in `text`");
        };
        match crate::preferences::write(&self.home, text) {
            Ok(()) => ToolOutcome::ok(format!(
                "Saved. The user sees it under Settings → General. The text before was:\n\n{current}"
            )),
            Err(error) => ToolOutcome::refused(format!("could not save the preferences: {error}")),
        }
    }

    /// Spec 69: the main agent names the thread, as the user would from the sidebar.
    fn set_title(&self, arguments: &Value) -> ToolOutcome {
        let title = arguments["title"]
            .as_str()
            .map(|title| title.split_whitespace().collect::<Vec<_>>().join(" "))
            .unwrap_or_default();
        if title.is_empty() {
            return ToolOutcome::refused("set_title needs a few words in `title`");
        }
        let store = crate::ledger::ThreadStore::new(self.home.join("threads"));
        match store.update_meta(&self.thread, |meta| meta.title = title.clone()) {
            Ok(_) => ToolOutcome::ok(format!("The thread is now called \"{title}\".")),
            Err(error) => ToolOutcome::refused(format!("could not rename the thread: {error}")),
        }
    }

    /// Spec 73: the thread's messages by number, in full, within `threads.handoverChars`.
    fn read_thread(&self, arguments: &Value) -> ToolOutcome {
        let store = crate::ledger::ThreadStore::new(self.home.join("threads"));
        let (meta, entries) = match (store.meta(&self.thread), store.entries(&self.thread)) {
            (Ok(meta), Ok(entries)) => (meta, entries),
            (Err(error), _) | (_, Err(error)) => {
                return ToolOutcome::refused(format!("could not read the thread: {error}"));
            }
        };
        let messages = thread_messages(&entries, &meta.provider);
        let total = messages.len();
        let number = |key: &str| {
            arguments[key]
                .as_u64()
                .and_then(|value| usize::try_from(value).ok())
        };
        let from = number("from").unwrap_or(1).max(1);
        let to = number("to").unwrap_or(total).min(total);
        if from > to {
            return ToolOutcome::ok(format!(
                "The thread has {total} messages; ask for numbers from 1 to {total}."
            ));
        }
        let budget = self
            .load()
            .map_or(24_000, |settings| settings.threads.handover_chars as usize);
        let mut lines = Vec::new();
        let mut used = 0;
        let mut last = from - 1;
        for (number, text) in &messages[from - 1..to] {
            let line = format!("#{number} {text}");
            let size = line.chars().count();
            if used + size > budget && !lines.is_empty() {
                break;
            }
            used += size;
            lines.push(line);
            last = *number;
        }
        if last < to {
            lines.push(format!(
                "(Stopped at #{last} to stay within threads.handoverChars; call read_thread with from {} for more.)",
                last + 1
            ));
        }
        ToolOutcome::ok(format!(
            "Messages #{from} to #{last} of {total}:\n\n{}",
            lines.join("\n\n")
        ))
    }

    /// The settings as the files say now: the global file with the project's laid over it.
    pub(super) fn load(&self) -> Result<Settings, String> {
        crate::settings::load_for_project(&self.home.join("settings.json"), self.project.as_deref())
    }

    /// Spec 48: the effective settings and which keys the project's file sets.
    fn read(&self, workers: &Workers) -> ToolOutcome {
        let project_keys = match &self.project {
            Some(project) => match SettingsFiles::project_keys(project) {
                Ok(keys) => keys,
                Err(reason) => return ToolOutcome::refused(reason),
            },
            None => Vec::new(),
        };
        let answer = serde_json::json!({
            "settings": workers.settings(),
            "fromProjectFile": project_keys,
            "globalFile": SettingsFiles::new(&self.home).global().display().to_string(),
            "projectFile": self.project.as_ref().map(|project| {
                crate::settings::project_file(project).display().to_string()
            }),
        });
        ToolOutcome::ok(serde_json::to_string_pretty(&answer).unwrap_or_default())
    }

    /// Spec 48 to 52: checks, writes and logs the change, then gives new workers the result.
    fn change(&self, arguments: &Value, hub: &RunHub, workers: &Workers) -> ToolOutcome {
        let scope = match arguments["scope"].as_str() {
            None | Some("global") => SettingScope::Global,
            Some("project") => SettingScope::Project,
            Some(other) => {
                return ToolOutcome::refused(format!(
                    "scope is `global` or `project`, not `{other}`"
                ));
            }
        };
        let request = ChangeRequest {
            scope,
            project: self.project.as_deref(),
            key: arguments["key"].as_str().unwrap_or_default(),
            value: arguments.get("value").cloned().unwrap_or(Value::Null),
            reason: arguments["reason"].as_str().unwrap_or_default(),
            thread: Some(self.thread.clone()),
        };
        let change = match SettingsFiles::new(&self.home).change(request) {
            Ok(change) => change,
            Err(reason) => return ToolOutcome::refused(reason),
        };
        let text = format!(
            "Change {}: `{}` in {} is now {} (was {}). This thread uses it from its next turn and new workers from their next delegate. The user can undo it from the thread.",
            change.id,
            change.key,
            change.file,
            change.after.as_deref().unwrap_or("unset"),
            change.before.as_deref().unwrap_or("unset"),
        );
        hub.record(ThreadEvent::SettingChanged { change });
        match self.load() {
            Ok(settings) => workers.set_settings(settings),
            Err(reason) => hub.record(ThreadEvent::Error {
                message: format!("the changed settings did not load: {reason}"),
            }),
        }
        ToolOutcome::ok(text)
    }
}

impl ThreadTools {
    /// Every tool this thread has, with those the app carries out.
    fn offered(&self) -> Value {
        crate::projects::tools::offer(
            crate::automations::request::offer(crate::mcp::thread_tools()),
            &self.settings.home,
            &self.settings.thread,
        )
    }
}

impl ToolHandler for ThreadTools {
    fn call(&self, tool: &str, arguments: Value) -> ToolFuture {
        let skills = self.skills.clone();
        let hub = self.hub.clone();
        let workers = self.workers.clone();
        let checks = self.checks.clone();
        let project = self.project.clone();
        let settings = self.settings.clone();
        let tool = tool.to_owned();
        Box::pin(async move {
            if hub.on_hold() {
                return ToolOutcome::refused("The user paused this thread.");
            }
            if crate::run_gate::closing(&hub.state())
                && !matches!(
                    tool.as_str(),
                    "gate_status" | "end_run" | "read_thread" | "read_playbook"
                )
            {
                return ToolOutcome::refused("The user stopped this work. Finish the reply.");
            }
            if hub.work_skill().as_os_str().is_empty()
                && let Some(outcome) = skills.call(&tool, &arguments)
            {
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments["id"].to_string(),
                    result: if outcome.is_error {
                        outcome.text.clone()
                    } else {
                        "ok".into()
                    },
                });
                return outcome;
            }
            if tool == "set_title" {
                let outcome = settings.set_title(&arguments);
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: outcome.text.clone(),
                });
                return outcome;
            }
            if tool == crate::automations::request::TOOL {
                let outcome = crate::automations::request::call(&settings.thread, &arguments).await;
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: outcome.text.clone(),
                });
                return outcome;
            }
            if crate::projects::tools::is_ours(&tool) {
                let outcome = crate::projects::tools::call(
                    &settings.home,
                    &settings.thread,
                    &tool,
                    &arguments,
                )
                .await;
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: outcome.text.clone(),
                });
                return outcome;
            }
            if tool == "show_html" {
                let result = crate::settings::load_for_project(
                    &settings.home.join("settings.json"),
                    settings.project.as_deref(),
                )
                .and_then(|loaded| {
                    let request =
                        serde_json::from_value(arguments).map_err(|error| error.to_string())?;
                    crate::renders::show(
                        &settings.home,
                        &settings.thread,
                        &project,
                        request,
                        &loaded.media,
                    )
                });
                let (title, outcome) = match result {
                    Ok((id, title, height)) => {
                        hub.record(ThreadEvent::Render {
                            id,
                            title: title.clone(),
                            height,
                        });
                        (
                            title,
                            ToolOutcome::ok("The user sees the page in the thread now."),
                        )
                    }
                    Err(reason) => (String::new(), ToolOutcome::refused(reason)),
                };
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: serde_json::json!({ "title": title }).to_string(),
                    result: outcome.text.clone(),
                });
                return outcome;
            }
            if tool == "show_media" {
                let paths: Vec<String> = arguments["paths"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                let media = crate::settings::load_from(&settings.home.join("settings.json"))
                    .map(|loaded| loaded.media)
                    .unwrap_or_default();
                let (groups, missing) = crate::media::show(&paths, &project, &media);
                let shown: usize = groups.iter().map(|group| group.files.len()).sum();
                let outcome = if shown == 0 {
                    ToolOutcome::refused(format!(
                        "nothing to show: {} not found",
                        missing.join(", ")
                    ))
                } else if missing.is_empty() {
                    ToolOutcome::ok(format!("The user sees {shown} in the thread now."))
                } else {
                    ToolOutcome::ok(format!(
                        "The user sees {shown} in the thread now; not found: {}",
                        missing.join(", ")
                    ))
                };
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: outcome.text.clone(),
                });
                if !groups.is_empty() {
                    hub.record(ThreadEvent::Media { groups });
                }
                return outcome;
            }
            if tool == "read_thread" {
                let outcome = settings.read_thread(&arguments);
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: format!("{} characters", outcome.text.chars().count()),
                });
                return outcome;
            }
            if tool == "read_preferences" || tool == "write_preferences" {
                let outcome = settings.preferences(&tool, &arguments);
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: outcome.text.clone(),
                });
                return outcome;
            }
            if tool == "read_settings" || tool == "change_setting" {
                let outcome = if tool == "read_settings" {
                    settings.read(&workers)
                } else {
                    settings.change(&arguments, &hub, &workers)
                };
                // A change that went through is its own line in the thread (spec 51).
                if tool == "read_settings" || outcome.is_error {
                    hub.record(ThreadEvent::ToolUse {
                        tool,
                        arguments: arguments.to_string(),
                        result: outcome.text.clone(),
                    });
                }
                return outcome;
            }
            if tool == "run_check" {
                let name = arguments["name"].as_str().unwrap_or_default();
                let outcome = checks
                    .run_for_thread(name, &hub, &settings.home, &settings.thread, &project)
                    .await;
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: outcome.text.clone(),
                });
                return outcome;
            }
            // Spec 71: no worker but a reader before the user approved the plan.
            if tool == "delegate"
                && let Some(reason) =
                    hub.plan_refusal(arguments["role"].as_str().unwrap_or_default())
            {
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: reason.to_owned(),
                });
                return ToolOutcome::refused(reason);
            }
            // Accepting a builder's work changes the project, which the run must allow first.
            if tool == "accept_worker" && hub.run_rules() && hub.state().phase != RunPhase::Begun {
                let reason = "Accepting a builder's changes edits the project, so the run must have begun. Read the stage's playbook with read_playbook, then call begin_stage, then accept_worker again.";
                hub.record(ThreadEvent::ToolUse {
                    tool,
                    arguments: arguments.to_string(),
                    result: reason.to_owned(),
                });
                return ToolOutcome::refused(reason);
            }
            if tool == "end_run" || tool == "gate_status" {
                hub.sync_review(&workers);
            }
            let mut arguments = arguments;
            if tool == "delegate"
                && let Some(brief) = arguments["brief"].as_str()
            {
                let context = hub.decision_context();
                if !context.is_empty() {
                    arguments["brief"] = Value::String(format!(
                        "{brief}\n\nCurrent user decisions override any older brief.\n{context}"
                    ));
                }
            }
            let revision = hub.plan_revision();
            match workers.call_at(&tool, &arguments, revision).await {
                Some(outcome) => {
                    if tool == "delegate" && !outcome.is_error && arguments["role"] == "reviewer" {
                        hub.reviewer_started();
                    }
                    hub.record(ThreadEvent::ToolUse {
                        tool,
                        arguments: arguments.to_string(),
                        result: outcome.text.clone(),
                    });
                    outcome
                }
                None => hub.call(&tool, arguments).await,
            }
        })
    }

    fn allows(&self, name: &str) -> bool {
        self.skills.allows(
            name,
            self.offered(),
            self.hub.work_skill().as_os_str().is_empty(),
        )
    }
    fn tools(&self) -> Value {
        let tools = self.offered();
        if self.hub.work_skill().as_os_str().is_empty() {
            self.skills.describe(tools)
        } else {
            tools
        }
    }
}
