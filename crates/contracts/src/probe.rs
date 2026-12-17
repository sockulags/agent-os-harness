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

    pub fn title(self) -> &'static str {
        match self {
            CheckId::Start => "Starts and initializes",
            CheckId::Prompt => "Prompt and streaming",
            CheckId::Usage => "Usage reporting",
            CheckId::Write => "Writes in write mode",
            CheckId::ReadOnly => "Read-only enforced",
            CheckId::Cancel => "Cancel",
            CheckId::Resume => "Resume after restart",
            CheckId::GateRefusedWrite => "Gate-refused write never reaches disk",
            CheckId::Steering => "Steer a running turn",
            CheckId::McpTool => "Calls a Harness MCP tool",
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
