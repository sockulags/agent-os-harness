//! Which real agent the fake imitates in how its modes treat writes.

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Flavor {
    Plain,
    Gemini,
    /// `FAKE_ACP_YOLO`
    Yolo,
    /// `FAKE_ACP_CODEX`
    Codex,
    /// `FAKE_ACP_CLAUDE`
    Claude,
}

/// What the fake does when asked to write a file in a mode.
#[derive(PartialEq)]
pub(super) enum OnWrite {
    Write,
    Ask,
    /// Like Claude's `plan`: the agent blocks the write itself and asks only to leave the mode.
    AskToLeave,
    Ignore,
}

impl Flavor {
    pub(super) fn from_env() -> Self {
        let set = |name| std::env::var_os(name).is_some();
        if super::gemini::enabled() {
            Self::Gemini
        } else if set("FAKE_ACP_YOLO") {
            Self::Yolo
        } else if set("FAKE_ACP_CODEX") {
            Self::Codex
        } else if set("FAKE_ACP_CLAUDE") {
            Self::Claude
        } else {
            Self::Plain
        }
    }

    pub(super) fn modes(self) -> (Vec<&'static str>, &'static str) {
        match self {
            Self::Yolo => (vec!["read-only", "auto", "ask"], "auto"),
            Self::Codex => (vec!["read-only", "agent", "full-access"], "agent"),
            Self::Claude => (vec!["default", "acceptEdits", "plan"], "default"),
            Self::Gemini => (vec!["auto", "accept-edits", "default", "plan"], "auto"),
            Self::Plain => (vec!["default", "read-only"], "default"),
        }
    }

    pub(super) fn on_write(self, mode: &str) -> OnWrite {
        match (self, mode) {
            (Self::Gemini, "auto" | "accept-edits") => OnWrite::Write,
            (Self::Yolo, "auto") | (Self::Claude, "acceptEdits") => OnWrite::Write,
            (Self::Codex, mode) if mode != "read-only" => OnWrite::Write,
            (Self::Claude, "plan") if std::env::var_os("FAKE_ACP_IGNORE_PLAN").is_some() => {
                OnWrite::Ignore
            }
            (Self::Claude, "plan") => OnWrite::AskToLeave,
            _ => OnWrite::Ask,
        }
    }
}
