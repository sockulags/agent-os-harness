use super::*;

/// A chat, its threads, repositories and memory. Kept in `projects.json` in the Harness home.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    /// What the project is about, in the user's words.
    #[serde(default)]
    pub about: String,
    /// The thread that is the project's chat.
    pub chat: String,
    pub created_at: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub repositories: Vec<ProjectRepository>,
    #[serde(default)]
    pub memory: Vec<String>,
    /// Turns Harness started in the chat since the user last wrote there.
    #[serde(default)]
    pub own_turns: u32,
    /// Threads that were archived with the project, so undoing brings back only those.
    #[serde(default)]
    #[ts(skip)]
    pub archived_with: Vec<String>,
    /// The latest news of each thread that the chat has heard.
    #[serde(default)]
    #[ts(skip)]
    pub told: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRepository {
    /// Unique in the project.
    pub name: String,
    /// The folder on this computer.
    pub path: String,
    /// `owner/name` on GitHub, when the folder has such a remote.
    pub github: Option<String>,
    /// Whether the project's agent added it, rather than the user.
    #[serde(default)]
    pub by_agent: bool,
}

/// Where a thread belongs. A thread without one stands alone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMember {
    pub project: String,
    /// The project's chat, rather than one of its threads.
    #[serde(default)]
    pub chat: bool,
}

/// The projects as the window shows them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectList {
    #[serde(default)]
    pub projects: Vec<Project>,
    /// How many turns Harness may start in a chat before the user writes again.
    #[serde(default)]
    pub turn_limit: u32,
}

/// What a new project starts with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDraft {
    pub name: String,
    pub about: String,
    pub provider: String,
    pub choice: ThreadChoice,
}
