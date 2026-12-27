use super::{PathBuf, Value, json};

/// The model choice the fake offers in `session/new`: `standard` or `strong`.
pub(super) fn config_options(model: &str, effort: &str) -> Value {
    let mut models = vec![json!({"value":"standard","name":"Standard"})];
    if !std::env::var_os("FAKE_ACP_RETIRE_STRONG").is_some_and(|path| PathBuf::from(path).exists())
    {
        models.push(json!({"value":"strong","name":"Strong"}));
    }
    if std::env::var_os("FAKE_ACP_MODEL_ALIAS").is_some() {
        models[0]["name"] = json!("Sonnet");
        if let Some(strong) = models.get_mut(1) {
            strong["name"] = json!("Opus");
        }
        models.push(json!({"value":"default","name":"Sonnet"}));
    }
    let model = if effort == "high" && std::env::var_os("FAKE_ACP_RESET_MODEL").is_some() {
        "standard"
    } else {
        model
    };
    json!([
        {
            "id": "model",
            "name": "Model",
            "category": "model",
            "type": "select",
            "currentValue": model,
            "options": models,
        },
        {
            "id": "effort",
            "name": "Effort",
            "category": "thought_level",
            "type": "select",
            "currentValue": effort,
            "options": [
                {"value": "low", "name": "Low"},
                {"value": "medium", "name": "Medium"},
                {"value": "high", "name": "High"},
            ],
        },
    ])
}

pub(super) fn scripted_update(text: &str, entry: Option<&mut super::Session>) -> Option<Value> {
    match text {
        "leave read-only" => Some(json!({
            "sessionUpdate": "current_mode_update", "currentModeId": "auto"
        })),
        "background progress" => Some(json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "diff-form", "status":"completed"
        })),
        "model fallback" => {
            let entry = entry.expect("model change needs a session");
            entry.model = "standard".into();
            entry.effort = "medium".into();
            Some(json!({
               "sessionUpdate":"config_option_update", "configOptions":config_options(&entry.model,&entry.effort)
            }))
        }
        "task progress" => Some(json!({"sessionUpdate":"plan","entries":[]})),
        "image" => Some(json!({
            "sessionUpdate": "agent_message_chunk",
            // The PNG signature is enough for the media fixture.
            "content": {"type": "image", "mimeType": "image/png", "data": "iVBORw0KGgo="},
        })),
        _ => None,
    }
}
