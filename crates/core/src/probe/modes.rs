pub(super) fn read_only_mode(modes: &[String]) -> Option<String> {
    modes
        .iter()
        .find(|mode| matches!(mode.as_str(), "read-only" | "plan"))
        .cloned()
}

/// A mode id that sounds like it skips permission prompts.
pub(super) fn skips_prompts(mode: &str) -> bool {
    let mode = mode.to_lowercase();
    ["bypass", "full", "yolo", "auto"]
        .iter()
        .any(|word| mode.contains(word))
}
