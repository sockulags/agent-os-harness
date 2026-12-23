//! Short, one-line details for the report.

pub(super) fn first_line(text: &str) -> String {
    text.lines().next().unwrap_or_default().to_owned()
}

pub(super) fn reply_detail(text: &str) -> String {
    // ACP adapters can stream startup warnings before the actual failure.
    let detail = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("Warning:"))
        .unwrap_or(text);
    truncate(detail)
}

pub(super) fn truncate(text: &str) -> String {
    preview(text.chars())
}

pub(super) fn preview(chars: impl Iterator<Item = char>) -> String {
    let mut result = String::new();
    let mut space = false;
    let mut remaining = 80;
    for ch in chars {
        if ch.is_whitespace() {
            space = !result.is_empty();
            continue;
        }
        if space && remaining > 0 {
            result.push(' ');
            remaining -= 1;
        }
        if remaining == 0 {
            result.push('…');
            break;
        }
        result.push(ch);
        remaining -= 1;
        space = false;
    }
    result
}
