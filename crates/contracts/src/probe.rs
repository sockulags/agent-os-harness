use super::*;

/// Provider checks, in the order the matrix shows them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CheckId {
    Start,
    Prompt,
    Usage,
    Write,
    ReadOnly,
    Cancel,
    Resume,
    GateRefusedWrite,
    McpTool,
    Steering,
}

impl CheckId {
    pub const COMMON: [CheckId; 9] = [
        CheckId::Start,
        CheckId::Prompt,
        CheckId::Usage,
        CheckId::Write,
        CheckId::ReadOnly,
        CheckId::Cancel,
        CheckId::Resume,
        CheckId::GateRefusedWrite,
        CheckId::McpTool,
    ];

    pub fn for_provider(antigravity: bool) -> impl Iterator<Item = Self> {
        Self::COMMON
            .into_iter()
            .chain(antigravity.then_some(Self::Steering))
    }

    /// What the check shows, for someone who has not read the probe. The app has the same titles
    /// in `checkWords.ts`, with what a failure means.
    pub fn title(self) -> &'static str {
        match self {
            CheckId::Start => "Starts",
            CheckId::Prompt => "Answers a message",
            CheckId::Usage => "Reports how much it used",
            CheckId::Write => "Can change files",
            CheckId::ReadOnly => "Leaves files alone in read-only mode",
            CheckId::Cancel => "Stops when you ask",
            CheckId::Resume => "Continues after a restart",
            CheckId::GateRefusedWrite => "Harness can stop it from changing files",
            CheckId::Steering => "Takes a message while it works",
            CheckId::McpTool => "Can use Harness's tools",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CheckStatus {
    Pass,
    Fail,
    Unsupported,
    Error,
    NotReached,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub id: CheckId,
    pub title: String,
    pub status: CheckStatus,
    pub detail: String,
    #[ts(type = "number | null")]
    pub ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ProviderStatus {
    Ready,
    NotInstalled,
    NotSignedIn,
    Error,
}
