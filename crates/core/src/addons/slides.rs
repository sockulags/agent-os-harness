//! Presentations. A deck is one HTML file in the project, which an agent writes with the `slides`
//! skill and the user edits, presents and exports beside the thread.

use std::path::Path;

use serde_json::{Value, json};

use super::Addon;
use crate::ledger::ThreadStore;
use crate::thread_files;

pub mod style;

const MAX_PRESENTATION: u64 = 100 * 1024 * 1024;

pub(crate) const ADDON: Addon = Addon {
    on: |addons| addons.slides,
    skill: Some(("slides", include_str!("slides/skill/SKILL.md"))),
    resource,
    tools,
    said: &[(
        "save_slide_style",
        ("saved 1 slide style", "saved # slide styles"),
    )],
    call,
    file: style::named,
};

fn resource(home: &Path, file: &str) -> Option<Result<String, String>> {
    let text = match file {
        "charts.md" => include_str!("slides/skill/charts.md"),
        "styles/squad.html" => include_str!("slides/skill/styles/squad.html"),
        "style" => return Some(style::for_agent(home, None)),
        _ => return Some(style::for_agent(home, Some(file.strip_prefix("style/")?))),
    };
    Some(Ok(text.to_owned()))
}

fn tools() -> Vec<Value> {
    vec![
        json!({"name":"save_slide_style","description":"Save the look of a slides file as a named style or template that the user can use for other presentations. Only when the user asks for it.","inputSchema":{"type":"object","properties":{"path":{"type":"string","description":"The .slides.html file in the project."},"name":{"type":"string"},"replace":{"type":"boolean","description":"True only when the user wants to replace the style of that name."}},"required":["path","name"]}}),
    ]
}

/// The one tool saves a style.
fn call(home: &Path, root: &Path, _tool: &str, args: &Value) -> Result<String, String> {
    let text = |name: &str| args[name].as_str().unwrap_or_default();
    let path = text("path").replace('\\', "/");
    let replace = args["replace"].as_bool().unwrap_or(false);
    style::save_from(root, home, &path, text("name"), replace)?;
    Ok(format!(
        "Saved as the style {}. The user finds it under Change style in the menu above a slide, and can ask for new slides in it by name.",
        text("name")
    ))
}

/// A PowerPoint file, as base64. What is in it is read in the front, which cannot run it.
pub fn presentation(store: &ThreadStore, id: &str, path: &str) -> Result<String, String> {
    use base64::Engine;
    let bytes = thread_files::data(store, id, path, ".pptx", MAX_PRESENTATION)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Puts new slides in the folder. A file with that name already there stays as it is.
pub fn create(store: &ThreadStore, id: &str, path: &str, text: &str) -> Result<String, String> {
    if !path.to_lowercase().ends_with(".slides.html") {
        return Err(format!("{path} is not a slides file."));
    }
    thread_files::create(store, id, path, text)
}

#[cfg(test)]
mod tests;
