use super::*;

/// The `agentOs` settings section.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AgentOsSettings {
    /// A local agent-os folder, the one holding `skills/work/`. When set it wins over `repo`.
    #[serde(default)]
    pub path: Option<String>,
    /// Spec 54: a Git repository (URL or path) Harness keeps a read-only checkout of.
    #[serde(default)]
    pub repo: Option<String>,
    /// A tag, branch or commit of `repo`; none means the repository's default branch.
    #[serde(default, rename = "ref")]
    pub git_ref: Option<String>,
    /// The folder inside `repo` that holds `skills/work/`; none means its root.
    #[serde(default)]
    pub folder: Option<String>,
}

/// Where the agent-os content comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum AgentOsKind {
    /// `agentOs.path`: a local folder, read as it is.
    Path,
    /// `agentOs.repo`: Harness's own checkout of a ref.
    Checkout,
    /// Neither is set.
    Unset,
}

/// Spec 55: the agent-os source in use, for the settings page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AgentOsSource {
    pub kind: AgentOsKind,
    /// The branch picker belongs to the upstream Agent OS repository.
    pub official_repo: bool,
    /// The upstream main branch and Work folder are selected, with no local override.
    pub main_active: bool,
    /// The folder holding `skills/work/` that new threads read.
    pub folder: Option<String>,
    pub repo: Option<String>,
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
    /// The commit of the checkout in use.
    pub commit: Option<String>,
    /// The repository's branches and tags, as last fetched.
    pub refs: Vec<String>,
    /// Why the source cannot be read, when it cannot.
    pub problem: Option<String>,
}
