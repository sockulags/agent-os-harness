//! Stands in for Claude Code as Hands-free uses it, when the real app is driven by a script.
//! `FAKE_CLAUDE` names a JSON file with a list of `{"has": text, "answer": object}`: the first
//! entry whose text is in what the user said answers. An action names its thread by a part of the
//! title and its folder by name. Every message is added to the same path with `.log` behind it.
use std::io::Write;

use serde_json::{Value, json};

/// The short name of what `wanted` describes, from the list that came with a message.
fn short_name(listed: &Value, wanted: &Value) -> Value {
    let (Some(rows), Some(wanted)) = (listed.as_array(), wanted.as_str()) else {
        return Value::Null;
    };
    let fits = |row: &&Value| row[1].as_str().is_some_and(|name| name.contains(wanted));
    rows.iter()
        .find(fits)
        .map_or(Value::Null, |row| row[0].clone())
}

fn main() {
    let Ok(file) = std::env::var("FAKE_CLAUDE") else {
        std::process::exit(1);
    };
    let (mut threads, mut folders) = (Value::Null, Value::Null);
    for line in std::io::stdin().lines() {
        let line = line.expect("the message is text");
        let event: Value = serde_json::from_str(&line).expect("the message parses");
        // Squad also asks Claude Code how much of the account is used.
        let Some(message) = event["message"]["content"].as_str() else {
            std::process::exit(1);
        };
        let mut log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(format!("{file}.log"))
            .expect("the log opens");
        writeln!(log, "{message}").expect("the log is written");
        let heard: Value = serde_json::from_str(message).expect("what was said parses");
        // The lists come again only when they have changed.
        for (kept, name) in [(&mut threads, "threads"), (&mut folders, "folders")] {
            if let Some(list) = heard.get(name) {
                kept.clone_from(list);
            }
        }
        let said = heard["said"].as_str().unwrap_or_default();
        let text = std::fs::read_to_string(&file).expect("the answers are readable");
        let answers: Vec<Value> = serde_json::from_str(&text).expect("the answers parse");
        let mut answer = answers
            .iter()
            .find(|answer| answer["has"].as_str().is_some_and(|has| said.contains(has)))
            .map_or_else(|| json!({"notes": [said]}), |found| found["answer"].clone());
        let actions = answer.get_mut("actions").and_then(Value::as_array_mut);
        for action in actions.into_iter().flatten() {
            action["thread"] = short_name(&threads, &action["thread"]);
            action["folder"] = short_name(&folders, &action["folder"]);
        }
        let result = json!({"type": "result", "is_error": false, "result": answer.to_string()});
        println!("{result}");
    }
}
