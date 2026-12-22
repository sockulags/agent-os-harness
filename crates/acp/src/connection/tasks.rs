//! Work that goes on after a prompt was answered: background commands, and turns the agent starts
//! by itself when one finishes. ACP has no word for it. Claude's adapter reports it to clients
//! that ask, in updates of its own. They are turned into tool calls here, with marked ids.

use super::acp;
use serde_json::{Value, json};

/// Marks a background command or monitor.
pub const TASK: &str = "task:";
/// Marks a turn the agent started without a prompt.
pub const TURN: &str = "turn:";

pub(super) fn capability() -> Option<acp::Meta> {
    json!({"jetbrains": {"air": {"version": 1, "capabilities": ["asyncTasks"]}}})
        .as_object()
        .cloned()
}

/// ACP has no status for stopped work, so it travels beside the call.
pub fn stopped(meta: Option<&acp::Meta>) -> bool {
    meta.is_some_and(|meta| meta.get("harnessStopped") == Some(&Value::Bool(true)))
}

/// `None` for a report that changes nothing here. Every other update passes unchanged.
pub(super) fn translate(mut params: Value) -> Option<Value> {
    let update = &params["update"];
    let kind = update["sessionUpdate"].as_str().unwrap_or_default();
    if !kind.starts_with("async_task_") {
        return Some(params);
    }
    let task = update["asyncTaskId"].as_str()?;
    // The adapter names the turns it reports as tasks. Only the start says so by type.
    let mark = if task.starts_with("autonomous-turn-") {
        TURN
    } else {
        TASK
    };
    let id = format!("{mark}{task}");
    params["update"] = match (kind, update["state"].as_str()) {
        ("async_task_spawned", _) => json!({
            "sessionUpdate": "tool_call", "toolCallId": id, "kind": "execute", "status": "in_progress",
            "title": update["name"].as_str().unwrap_or("Background command"),
        }),
        ("async_task_state_update", Some(state @ ("completed" | "failed"))) => json!({
            "sessionUpdate": "tool_call_update", "toolCallId": id, "status": state,
        }),
        ("async_task_state_update", Some("stopped")) => json!({
            "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed",
            "_meta": {"harnessStopped": true},
        }),
        _ => return None,
    };
    Some(params)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(update: Value) -> Option<acp::SessionUpdate> {
        let params = translate(json!({"sessionId": "s", "update": update}))?;
        let read: acp::SessionNotification = serde_json::from_value(params).unwrap();
        Some(read.update)
    }

    #[test]
    fn background_work_arrives_as_marked_calls() {
        let started = read(
            json!({"sessionUpdate": "async_task_spawned", "asyncTaskId": "b1",
            "name": "Run the tests", "taskType": "shell"}),
        );
        let Some(acp::SessionUpdate::ToolCall(call)) = started else {
            panic!("{started:?}")
        };
        assert_eq!(
            (&*call.tool_call_id.0, &*call.title),
            ("task:b1", "Run the tests")
        );
        for (state, status, halted) in [
            ("completed", acp::ToolCallStatus::Completed, false),
            ("failed", acp::ToolCallStatus::Failed, false),
            ("stopped", acp::ToolCallStatus::Completed, true),
        ] {
            let ended = read(json!({"sessionUpdate": "async_task_state_update",
                "asyncTaskId": "autonomous-turn-1", "state": state}));
            let Some(acp::SessionUpdate::ToolCallUpdate(update)) = ended else {
                panic!("{ended:?}")
            };
            assert_eq!(&*update.tool_call_id.0, "turn:autonomous-turn-1");
            assert_eq!(update.fields.status, Some(status));
            assert_eq!(stopped(update.meta.as_ref()), halted);
        }
    }

    #[test]
    fn progress_is_left_out_and_other_updates_pass() {
        for update in [
            json!({"sessionUpdate": "async_task_progress", "asyncTaskId": "b1"}),
            json!({"sessionUpdate": "async_task_state_update", "asyncTaskId": "b1", "state": "running"}),
            json!({"sessionUpdate": "async_task_spawned"}),
        ] {
            assert!(read(update).is_none());
        }
        let text = json!({"update": {"sessionUpdate": "agent_message_chunk"}});
        assert_eq!(translate(text.clone()), Some(text));
    }
}
