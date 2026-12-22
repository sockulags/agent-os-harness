use super::*;

/// Who gets an extra MCP server: the main agent or a worker role.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum McpTarget {
    Main,
    Reader,
    Builder,
    Verifier,
    Reviewer,
    Judge,
}

impl From<Role> for McpTarget {
    fn from(role: Role) -> Self {
        match role {
            Role::Reader => Self::Reader,
            Role::Builder => Self::Builder,
            Role::Verifier => Self::Verifier,
            Role::Reviewer => Self::Reviewer,
            Role::Judge => Self::Judge,
        }
    }
}

/// One extra MCP server: `command` (stdio) or `url` (HTTP), never both.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ExtraMcpServer {
    pub name: String,
    /// The program to start, best as an absolute path; agents start it themselves.
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Who gets it. Empty means nobody, so an entry can be kept but switched off.
    #[serde(default)]
    pub to: Vec<McpTarget>,
}

/// The MCP servers of one project's settings file, as the user approved them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedServers {
    pub project: String,
    pub servers: Vec<ExtraMcpServer>,
}
