use super::*;

/// A command may match several categories. The strongest decision wins.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CommandPermission {
    Allow,
    Ask,
    Deny,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CommandCategory {
    GithubIssues,
    PullRequests,
    Workflows,
    GitPush,
    ForcePush,
    Merge,
    Publish,
    Deploy,
    Delete,
    Database,
    Network,
    Messages,
}

/// One category in Settings. A missing inherited value means the older patterns
/// ask for some commands in this category and allow others.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CommandAccess {
    pub category: CommandCategory,
    pub inherited: Option<CommandPermission>,
    pub selected: Option<CommandPermission>,
    pub locked: bool,
}

/// What the user is asked to allow, so that the question can explain itself. Only Harness fills it
/// in, never the agent, except for `purpose`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Approval {
    pub action: ApprovalAction,
    /// The command, the change or the tool, whole.
    pub subject: String,
    /// What the command does as far as Harness's own rules know it.
    pub effects: Vec<CommandCategory>,
    pub why: ApprovalReason,
    /// The agent's own words for what the command is for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub purpose: Option<String>,
    /// What a force push takes from the remote branch, when the command says plainly which one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub overwrites: Option<Overwrites>,
}

/// Commits that are only on a remote branch, counted as of the last time it was fetched.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Overwrites {
    /// With its remote, such as `origin/main`.
    pub branch: String,
    pub commits: u32,
    /// The newest of them.
    #[serde(default)]
    pub latest: Vec<LostCommit>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LostCommit {
    pub subject: String,
    pub author: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ApprovalAction {
    Command,
    Files,
    Tool,
}

/// The rule that made Harness ask.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ApprovalReason {
    /// The thread's trust is Ask me.
    AskMe,
    /// The user's or the built-in rule for this kind of command says Ask.
    Category { category: CommandCategory },
    /// One of the user's own patterns matches.
    Pattern { pattern: String },
    /// The change may loosen what agents are allowed to do.
    OwnFile,
    /// A project's chat leads threads and leaves the files to them.
    ProjectChat,
}

/// The `gate` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GateSettings {
    /// Optional user overrides for the built-in command categories.
    #[serde(default)]
    pub permissions: BTreeMap<CommandCategory, CommandPermission>,
    /// Original Auto policy. Extra user-defined expressions still require confirmation.
    #[serde(default = "default_confirm_patterns")]
    pub confirm_patterns: Vec<String>,
    /// Follow-up prompts in a row, when a turn ends with the run's rules unmet, before the turn
    /// ends anyway and the thread shows what was missing.
    #[serde(default = "default_follow_up_limit")]
    pub follow_up_limit: u32,
    /// Shell commands matching one of these are refused to every worker, without a card: what
    /// the beta's `worker.md` says a worker never does.
    #[serde(default = "default_worker_refuse_patterns")]
    pub worker_refuse_patterns: Vec<String>,
    /// How long `ask_user` holds the agent's tool call before it tells the agent to end its
    /// turn; the user's later answer then arrives as their next message. Agents drop a tool call
    /// they wait on for long (Claude Code's HTTP MCP calls give up after about a minute).
    #[serde(default = "default_question_wait_seconds")]
    pub question_wait_seconds: u64,
    /// Workers may ask the user through `ask_user`; the card names the worker. Off, a worker
    /// makes the choice it can undo and reports instead, as the beta's `worker.md` says.
    #[serde(default = "yes")]
    pub worker_questions: bool,
    /// The main agent only orchestrates: the gate refuses its own edits to the project's code,
    /// so the work goes to builders and its context stays short. Evidence and plans it may
    /// still write. Spec 72: one of the run rules, which hold at trust Ask me only.
    #[serde(default = "yes")]
    pub orchestrate_only: bool,
    /// Spec 71: the main agent proposes its plan with `propose_plan`, and no worker but a
    /// reader starts until the user approved it. Spec 72: one of the run rules, which hold at
    /// trust Ask me only.
    #[serde(default = "yes")]
    pub plan_first: bool,
    /// Independent reviews in a row that send required fixes back to the main agent without
    /// the user writing. Past this the thread stops as blocked and waits for them, so two agents
    /// that keep disagreeing cannot spend quota all night.
    #[serde(default = "default_review_rounds")]
    pub review_rounds: u32,
}

/// Where a command starts: the start of the line, after a separator or `$(`, or after the
/// (maybe quoted) script of a shell wrapper (`bash -lc`, `pwsh -Command`, `cmd /c`), then any `sudo`, `env`
/// or `NAME=value` in front. Patterns begin here so a word in an argument does not count.
pub const COMMAND_START: &str = r#"(?:^|[;&|(\n`]|\$\(|\s(?:-l?c|-Command|/c)\s+['"]?)\s*(?:(?:sudo|env|nohup|time)\s+|\w+=\S*\s+)*"#;

fn at_command_start(patterns: &[&str]) -> Vec<String> {
    patterns
        .iter()
        .map(|pattern| format!("{COMMAND_START}{pattern}"))
        .collect()
}

fn default_worker_refuse_patterns() -> Vec<String> {
    let mut patterns = at_command_start(&[r"git(?:\s+-C\s+\S+)?\s+push\b"]);
    patterns.extend(default_confirm_patterns());
    patterns
}

/// Keep the original confirmation strings stable for existing settings files.
/// Several old patterns covered multiple actions. Each more precise rule below
/// inherits the old choice until the user sets a category explicitly.
pub struct CommandPattern {
    pub category: CommandCategory,
    pub expression: &'static str,
    pub previous: Option<String>,
}

pub fn command_patterns() -> Vec<CommandPattern> {
    use CommandCategory::*;
    let mut rules = Vec::new();
    let mut add = |category, expression, previous: Option<&str>| {
        rules.push(CommandPattern {
            category,
            expression,
            previous: previous.map(|pattern| {
                if category == Database {
                    pattern.to_owned()
                } else {
                    format!("{COMMAND_START}{pattern}")
                }
            }),
        })
    };
    add(GitPush, r"git(?:\s+-C\s+\S+)?\s+push\b", None);
    let pattern = r"git(?:\s+-C\s+\S+)?\s+merge(?:\s|$)";
    add(Merge, pattern, Some(pattern));
    let pattern =
        r"git(?:\s+-C\s+\S+)?\s+push\b[^;&|\n]*(?:--force\b|--force-with-lease\b|\s-f\b|\s\+\S)";
    add(ForcePush, r"git(?:\s+-C\s+\S+)?\s+push\b", Some(pattern));
    let pr = r"gh\s+pr\s+(?:merge|create|comment|edit|close|reopen|review)\b";
    add(
        PullRequests,
        r"gh\s+pr\s+(?:create|comment|edit|close|reopen|review)\b",
        Some(pr),
    );
    add(Merge, r"gh\s+pr\s+merge\b", Some(pr));
    let issue = r"gh\s+issue\s+(?:create|comment|edit|close|reopen|delete)\b";
    add(
        GithubIssues,
        r"gh\s+issue\s+(?:create|comment|edit|close|reopen)\b",
        Some(issue),
    );
    add(Delete, r"gh\s+issue\s+delete\b", Some(issue));
    let release = r"gh\s+release\s+(?:create|delete|edit|upload)\b";
    add(
        Publish,
        r"gh\s+release\s+(?:create|edit|upload)\b",
        Some(release),
    );
    add(Delete, r"gh\s+release\s+delete\b", Some(release));
    let pattern = r"gh\s+workflow\s+run\b";
    add(Workflows, pattern, Some(pattern));
    let pattern = r"gh\s+api\b[^;&|\n]*(?:\bmerge\b|\s-X\s*(?:POST|PUT|PATCH|DELETE)\b|\s--method\s+(?:POST|PUT|PATCH|DELETE)\b|\s-[fF]\s)";
    add(Network, pattern, Some(pattern));
    let pattern = r"(?:npm|pnpm|yarn|cargo|gem|poetry|uv)\s+publish\b";
    add(Publish, pattern, Some(pattern));
    let pattern = r"(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:deploy|release)\b";
    add(Deploy, pattern, Some(pattern));
    let pattern = r"twine\s+upload\b";
    add(Publish, pattern, Some(pattern));
    let pattern = r"dotnet\s+nuget\s+push\b";
    add(Publish, pattern, Some(pattern));
    let pattern = r"(?:vercel|netlify|flyctl|fly|firebase|wrangler)\b[^;&|\n]*\bdeploy\b";
    add(Deploy, pattern, Some(pattern));
    let pattern = r"vercel\b[^;&|\n]*\s--prod\b";
    add(Deploy, pattern, Some(pattern));
    let pattern = r"(?:terraform|pulumi)\s+(?:apply|up|destroy)\b";
    add(Deploy, pattern, Some(pattern));
    let pattern = r"kubectl\s+(?:apply|delete|rollout)\b";
    add(Deploy, pattern, Some(pattern));
    let pattern = r"helm\s+(?:install|upgrade|uninstall)\b";
    add(Deploy, pattern, Some(pattern));
    let pattern = r"rm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-r\s+-f|-f\s+-r)";
    add(Delete, pattern, Some(pattern));
    let pattern = r"(?:Remove-Item|rd|rmdir)\b[^;&|\n]*\s(?:-Recurse|/s)\b";
    add(Delete, pattern, Some(pattern));
    let pattern = r"(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^;&|\n]*(?:\s-X\s*(?:POST|PUT|PATCH|DELETE)\b|\s--request\s+(?:POST|PUT|PATCH|DELETE)\b|\s--data\b|\s-d\s|\s--post-data\b|\s-Method\s+(?:Post|Put|Patch|Delete)\b)";
    add(Network, pattern, Some(pattern));
    let pattern = r"(?:sendmail|mail|mailx|Send-MailMessage)\b";
    add(Messages, pattern, Some(pattern));
    let pattern = r"\b(?:drop|truncate)\s+(?:table|database|schema)\b";
    add(Database, pattern, Some(pattern));
    let pattern = r"\bdelete\s+from\b";
    add(Database, pattern, Some(pattern));
    rules
}

fn default_confirm_patterns() -> Vec<String> {
    let mut patterns: Vec<_> = command_patterns()
        .into_iter()
        .filter_map(|rule| rule.previous)
        .collect();
    patterns.dedup();
    patterns
}

fn default_follow_up_limit() -> u32 {
    2
}

fn default_review_rounds() -> u32 {
    3
}

fn default_question_wait_seconds() -> u64 {
    45
}

impl Default for GateSettings {
    fn default() -> Self {
        Self {
            permissions: BTreeMap::new(),
            confirm_patterns: default_confirm_patterns(),
            follow_up_limit: default_follow_up_limit(),
            worker_refuse_patterns: default_worker_refuse_patterns(),
            question_wait_seconds: default_question_wait_seconds(),
            worker_questions: true,
            orchestrate_only: true,
            plan_first: true,
            review_rounds: default_review_rounds(),
        }
    }
}
