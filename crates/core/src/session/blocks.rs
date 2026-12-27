use super::*;

/// The prompt's blocks: the text with every attachment's path listed, then the images as image
/// blocks when the agent takes them, so it can both see them and refer to the files.
pub(super) fn prompt_blocks(
    text: &str,
    attachments: &[MediaFile],
    images: bool,
) -> Vec<acp::ContentBlock> {
    let mut text = text.to_owned();
    if !attachments.is_empty() {
        text.push_str("\n\nAttached by the user:");
        for file in attachments {
            text.push_str(&format!("\n- {}", file.path));
        }
    }
    let mut blocks = vec![acp::ContentBlock::Text(acp::TextContent::new(text))];
    if images {
        for file in attachments {
            let mime = crate::media::mime_of(Path::new(&file.path));
            // The image types every provider's model reads; others go as their path only.
            if !matches!(
                mime,
                "image/png" | "image/jpeg" | "image/gif" | "image/webp"
            ) {
                continue;
            }
            if let Ok(bytes) = std::fs::read(&file.path) {
                blocks.push(acp::ContentBlock::Image(acp::ImageContent::new(
                    STANDARD.encode(bytes),
                    mime,
                )));
            }
        }
    }
    blocks
}

pub(crate) fn text_of(block: &acp::ContentBlock) -> Option<&str> {
    match block {
        acp::ContentBlock::Text(text) => Some(&text.text),
        _ => None,
    }
}

pub(crate) fn plan_of(plan: acp::Plan, hub: Option<&RunHub>) -> ThreadEvent {
    let (entries, statuses): (Vec<_>, Vec<_>) = plan
        .entries
        .into_iter()
        .map(|entry| (entry.content, plain(&entry.status)))
        .unzip();
    ThreadEvent::Plan {
        plan_revision: hub.map(|hub| hub.plan_progress(statuses.iter().cloned())),
        entries,
        statuses,
    }
}

/// Claude's own Agent (formerly Task) tool, which the adapter names in the call or its `_meta`.
pub(super) fn starts_subagent(call: &acp::ToolCall) -> bool {
    let name = call.name.as_deref().or_else(|| {
        call.meta
            .as_ref()?
            .get("claudeCode")?
            .get("toolName")?
            .as_str()
    });
    matches!(name, Some("Agent" | "Task"))
}

pub(crate) fn plain<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default()
}
