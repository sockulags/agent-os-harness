//! Lets a thread's agent ask the app to watch a pull request. The app owns the watches, so it
//! installs the way in once. Without it, as in the command line client, the tool is not offered.

use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;

use serde_json::{Value, json};

use crate::mcp::ToolOutcome;

pub const TOOL: &str = "watch_pull_request";

/// What one agent asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub thread: String,
    pub number: u32,
    pub when_checks_pass: Option<String>,
}

pub type Answer = Pin<Box<dyn Future<Output = Result<String, String>> + Send>>;
type Watcher = Box<dyn Fn(Request) -> Answer + Send + Sync>;

static WATCHER: OnceLock<Watcher> = OnceLock::new();

pub fn install(watcher: impl Fn(Request) -> Answer + Send + Sync + 'static) {
    let _ = WATCHER.set(Box::new(watcher));
}

/// Adds the tool to a thread's list when the app can carry it out.
pub(crate) fn offer(mut tools: Value) -> Value {
    if WATCHER.get().is_some()
        && let Some(list) = tools.as_array_mut()
    {
        list.push(schema());
    }
    tools
}

fn schema() -> Value {
    json!({
        "name": TOOL,
        "description": "Have Harness watch an open pull request of this project and wake this thread with a message when checks fail or someone comments. Use it instead of a background command that waits for CI, then end your turn. The watch survives a restart. Set when_checks_pass to what you will do once every check has passed, such as a merge the user asked for. You are told once, a few minutes after they pass. It gives no permissions.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "number": {"type": "integer", "minimum": 1, "description": "The pull request's number."},
                "when_checks_pass": {"type": "string", "description": "The task to hand back to you when all checks have passed. Leave it out to hear only of failures and comments. The pull request needs at least one check."},
            },
            "required": ["number"],
        },
    })
}

fn read(thread: &str, arguments: &Value) -> Result<Request, String> {
    let number = arguments["number"]
        .as_u64()
        .and_then(|number| u32::try_from(number).ok())
        .filter(|number| *number > 0)
        .ok_or("watch_pull_request needs the pull request's number")?;
    let task = arguments["when_checks_pass"].as_str().map(str::trim);
    if task.is_some_and(|task| task.chars().count() > 2_000) {
        return Err("Keep when_checks_pass within 2000 characters.".into());
    }
    Ok(Request {
        thread: thread.to_owned(),
        number,
        when_checks_pass: task.filter(|task| !task.is_empty()).map(str::to_owned),
    })
}

pub(crate) async fn call(thread: &str, arguments: &Value) -> ToolOutcome {
    let Some(watcher) = WATCHER.get() else {
        return ToolOutcome::refused("Harness cannot watch pull requests here.");
    };
    let answer = match read(thread, arguments) {
        Ok(request) => watcher(request).await,
        Err(reason) => Err(reason),
    };
    match answer {
        Ok(text) => ToolOutcome::ok(text),
        Err(reason) => ToolOutcome::refused(reason),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_number_and_an_optional_task() {
        let read = |value: Value| read("t", &value);
        let asked = read(json!({"number": 7, "when_checks_pass": " Merge it "})).unwrap();
        assert_eq!((asked.thread.as_str(), asked.number), ("t", 7));
        assert_eq!(asked.when_checks_pass.as_deref(), Some("Merge it"));
        let plain = read(json!({"number": 7, "when_checks_pass": " "})).unwrap();
        assert_eq!(plain.when_checks_pass, None);
        for bad in [
            json!({}),
            json!({"number": 0}),
            json!({"number": "7"}),
            json!({"number": 7, "when_checks_pass": "x".repeat(2_001)}),
        ] {
            assert!(read(bad).is_err());
        }
    }
}
