//! Where roles run in a thread, and what its project sets.

use super::*;

/// Where a role runs in one thread, after settings and the main agent's provider.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RoleAssignment {
    pub role: Role,
    pub provider: String,
    pub model: Option<String>,
    /// The thread's reasoning level, on the main agent's provider only (spec 63).
    #[serde(default)]
    pub thought_level: Option<String>,
}

/// A role's next assignment in the open session. A blocked role has a reason and no assignment.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRoute {
    pub role: Role,
    pub assignment: Option<RoleAssignment>,
    pub reason: String,
    pub override_provider: Option<String>,
}

/// Read on demand for the current thread. No project content leaves the desktop.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectContext {
    pub allowed_providers: Option<Vec<String>>,
    pub available_providers: Vec<String>,
    pub routes: Vec<ProjectRoute>,
    pub can_override: bool,
    pub checks: BTreeMap<String, String>,
    pub guidance: BTreeMap<String, String>,
    /// MCP servers the project's file asks for, waiting for the user's approval.
    pub pending_servers: Vec<ExtraMcpServer>,
}
