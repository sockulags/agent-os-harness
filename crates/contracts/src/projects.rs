use super::*;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProjectReply {
    pub thread: Option<String>,
    pub quote: String,
    /// Timestamp of the inline update being answered, for presentation only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub parent: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProjectDelivery {
    pub chat: String,
    pub recipient: String,
    pub at: String,
    pub sequence: String,
}

/// A manual answer for display in a project's conversation. Never a pending decision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAnswer {
    pub thread: String,
    pub id: String,
    pub asked_at: String,
    pub answered_at: String,
    pub question: String,
    pub answer: String,
    pub steps: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub approval: Option<Approval>,
    /// Set when the card asks several questions. `question` then only sums them up.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub set: Option<QuestionSet>,
}

/// A chat, its threads, repositories and memory. Kept in `projects.json` in the Harness home.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    #[serde(default)]
    #[ts(skip)]
    pub squad: SquadState,
    #[serde(default)]
    #[ts(skip)]
    pub squad_defaults_version: u8,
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
    /// Lines an agent saved, with when. The others are the user's own.
    #[serde(default)]
    pub saved_by_agent: BTreeMap<String, String>,
    /// Files the user took off the list, with when. One that a thread shows again comes back.
    #[serde(default)]
    #[ts(skip)]
    pub hidden_files: BTreeMap<String, String>,
    /// Turns Harness started in the chat since the user last wrote there.
    #[serde(default)]
    pub own_turns: u32,
    /// Came with a backup, so its chat starts no turn until the user writes there.
    #[serde(default)]
    pub paused: bool,
    /// When the user was last in the chat.
    #[serde(default)]
    #[ts(skip)]
    pub seen: Option<String>,
    /// Threads that were archived with the project, so undoing brings back only those.
    #[serde(default)]
    #[ts(skip)]
    pub archived_with: Vec<String>,
    /// Chat-created threads still following the project picker and their last inherited mode.
    /// No entry means an independent choice, including threads imported from older versions.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(skip)]
    pub inherited_trust: BTreeMap<String, Trust>,
    /// The latest news of each thread that the chat has heard.
    #[serde(default)]
    #[ts(skip)]
    pub told: BTreeMap<String, String>,
    /// Work its threads handed over, oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<ProjectHandoff>>")]
    pub handoffs: Vec<ProjectHandoff>,
}

/// Work that a thread found and that another thread should do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectHandoff {
    /// Unique in the project.
    pub id: String,
    pub from: String,
    pub title: String,
    pub at: String,
    /// The thread that has the work now. None while it waits for the project's chat.
    pub to: Option<String>,
    /// What the thread adds. Kept until the work has reached a thread.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[ts(skip)]
    pub brief: String,
    /// What the user wrote about it, word for word.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(skip)]
    pub words: Vec<String>,
    /// Whether the project's chat has heard of it.
    #[serde(default)]
    #[ts(skip)]
    pub told: bool,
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

/// How one of the project's threads stands when the user is back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AwayItem {
    pub thread: String,
    pub title: String,
    pub status: ThreadStatus,
    /// The question, the problem or the start of the last reply.
    pub words: Option<String>,
}

/// What happened since the user was last in the project's chat.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAway {
    pub since: String,
    pub items: Vec<AwayItem>,
}

/// A file in the project's own folder, or one that a thread was given or showed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub file: MediaFile,
    /// When it changed, or when the thread showed it.
    pub at: String,
    /// The thread it comes from.
    pub thread: Option<String>,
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SquadRole {
    pub id: String,
    pub name: String,
    pub animal: String,
    pub task: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SquadMember {
    pub role: SquadRole,
    pub thread: Option<String>,
    pub removed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SquadAssignment {
    pub id: String,
    pub members: Vec<SquadMember>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SquadSelection {
    // Only automatic suggestions may continue existing work on first dispatch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub automatic: Option<bool>,
    pub revision: String,
    pub roles: Vec<SquadRole>,
    pub save_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SquadState {
    pub revision: String,
    pub defaults: Vec<SquadRole>,
    pub assignments: Vec<SquadAssignment>,
}

impl Default for SquadState {
    fn default() -> Self {
        Self {
            revision: "0".into(),
            defaults: [
                ("jo", "Jo", "rabbit", "Builder"),
                ("sam", "Sam", "owl", "Reviewer"),
                ("kit", "Kit", "octopus", "Researcher"),
                ("pip", "Pip", "turtle", "Tester"),
            ]
            .into_iter()
            .map(|(id, name, animal, task)| SquadRole {
                id: id.into(),
                name: name.into(),
                animal: animal.into(),
                task: task.into(),
            })
            .collect(),
            assignments: Vec::new(),
        }
    }
}
