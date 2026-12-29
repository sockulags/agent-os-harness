//! The tools agents see, with their input schemas.

use serde_json::{Value, json};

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
            "description": "Start a fresh list for new work or update the current list beside the thread. At Ask me, write the list before begin_stage. For a dependency graph give every step a unique id, list prerequisites first in dependsOn, and use that id as the delegated worker group. After a worker fails or stops, set its step to in_progress to take over or completed when resolved. If repeating a status, name the worker in takeOverFrom. Keep steps under 80 characters.",
            "inputSchema": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {
                    "type": "object",
                    "properties": {
                        "text": {"type": "string"},
                        "id": {"type": "string"},
                        "dependsOn": {"type": "array", "items": {"type": "string"}}, "takeOverFrom": {"type": "string"},
                        "status": {"type": "string", "enum": ["pending", "in_progress", "completed"]},
                    },
                    "required": ["text"],
                }}},
                "required": ["items"],
            },
        },
        {
            "name": "ask_user",
            "description": "Ask a question in the thread. Provide short button labels in options, or omit them for free text. When you need several answers, ask up to four at once in questions instead of one card after another: the user goes through them and you get all the answers together. If the card stays unanswered, do not guess. Finish what does not depend on it, then end your turn.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "question": {"type": "string", "description": "The question alone, without the choices."},
                    "options": {"type": "array", "items": {"type": "string"}, "description": "The choices, each a short label."},
                    "recommended": {"type": "string", "description": "The option you recommend, exactly as in options. A recommendation never grants permission."},
                    "questions": {
                        "type": "array", "maxItems": 4,
                        "description": "Several questions at once, in place of question. Put the most important first. None may depend on the answer to another.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "question": {"type": "string"},
                                "options": {"type": "array", "items": {"type": "string"}},
                                "recommended": {"type": "string"},
                            },
                            "required": ["question"],
                        },
                    },
                },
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
            "description": "Offer a plan for approval. Its steps become the task list. A rejection or dismissal leaves dependent work on hold.",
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
                    "title": {"type": "string", "description": "Short task title, such as \"Fix the form and add a test\" or \"Review the fix\". Shown in the thread."},
                    "group": {"type": "string", "description": "The issue or plan unit this task belongs to, such as \"#43 Address picker in checkout\". Tasks with the same group show together; leave it out for a single task."},
                    "model": {"type": "string", "description": "Optional model from the provider's allowed list."},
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
            "description": "Read user preferences from preferences.md.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "write_preferences",
            "description": "Update preferences only at the user's request. Show the saved text in your reply.",
            "inputSchema": {
                "type": "object",
                "properties": {"text": {"type": "string", "description": "Full replacement text."}},
                "required": ["text"],
            },
        },
        {
            "name": "show_html",
            "description": "Render HTML, charts or diagrams directly in the thread via html or path. Prefer inline html for a standalone visual. Use a file only if requested. Files and complete documents retain browser styling. Use an HTML fragment or include <meta name=harness-theme> for the Harness theme, transparent fluid layout, inherited fonts and CSS variables --foreground, --muted-foreground, --border, --primary and --chart-1 through --chart-6. Harness provides the frame and adjusts height to fit. Avoid fixed heights and internal scrolling. Load render://lib/chart.js for offline charts and redraw on harness-theme. Label units and give conclusions in text. For a flow without requested HTML you may instead reply with a fenced diagram block containing JSON like {\"title\":\"Flow\",\"nodes\":[{\"id\":\"a\",\"label\":\"Read\"},{\"id\":\"b\",\"label\":\"Save\"}],\"edges\":[\"a -> b\"]}. Without being asked, reply with one of these fenced JSON blocks when it replaces a paragraph the user would otherwise have to read. Harness draws it in its own style. difference: the same thing before and after, as two screenshots you took or two measured amounts, {\"title\":\"The conclusion\",\"before\":{\"label\":\"Before\",\"image\":\"old.png\"},\"after\":{\"label\":\"Now\",\"image\":\"new.png\"}} or {\"title\":\"The conclusion\",\"unit\":\"files read\",\"before\":{\"amount\":2000},\"after\":{\"amount\":40}}. steps: 2 to 7 things that happen in order, {\"title\":\"The conclusion\",\"steps\":[{\"icon\":\"phone\",\"title\":\"You press Send\",\"text\":\"One sentence.\"}]}, icons alert, app, agent, branch, check, clock, cloud, code, computer, database, eye, file, folder, key, lock, mail, message, phone, release, search, send, server, settings, test, user. choice: 2 to 4 options that answer the same questions, {\"title\":\"What is chosen\",\"options\":[{\"name\":\"Short name\",\"recommended\":true,\"facts\":{\"Speed\":\"Fast\"}}],\"say\":\"Why.\"}. Use at most one in a reply and most replies need none: not for a short answer, routine work, one fact or what the text already says. Describe what changes for the user rather than files. Never invent pictures or numbers. When you cannot continue without an answer, use ask_user instead of choice.",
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
            "description": concat!(
                "Display images, videos, files or folders of images inline in the conversation. ",
                "For an editable document in Squad, reply directly with JSON in a fenced code block labeled squad. ",
                r#"Docs or Markdown: {"kind":"docs","title":"Title","body":"Markdown text"} (use kind "md" for Markdown). "#,
                r#"Slides: {"kind":"slides","title":"Title","theme":"Ocean","slides":[{"layout":"Cover","title":"Title","body":"Short text","notes":"Speaker notes"}]}. "#,
                "Use Cover, Content or Statement for each slide. Include the request field when supplied. ",
                "Provide a separate file too if requested."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {"paths": {"type": "array", "items": {"type": "string"}, "description": "Absolute paths, or paths relative to the project."}},
                "required": ["paths"],
            },
        },
        {
            "name": "set_title",
            "description": "Give this thread a short title describing the goal. Update it only when the goal changes.",
            "inputSchema": {
                "type": "object",
                "properties": {"title": {"type": "string", "description": "Three to seven words, sentence case, no ids or paths."}},
                "required": ["title"],
            },
        },
        {
            "name": "read_thread",
            "description": "Read earlier messages and finished worker reports by number, including text omitted during handover.",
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
            "description": "Change an unlocked Harness setting and explain why. The user can undo it. Applies from the next turn or delegation.",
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
                    tool["description"] = json!("Post a blocking choice to the main conversation, or up to four at once in questions. The coordinator receives the answer. Continue independent work and report what still depends on the decision.");
                }
                tool
            })
            .collect(),
    )
}
