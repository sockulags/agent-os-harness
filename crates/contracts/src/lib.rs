//! Types that cross a boundary between Harness parts: UI, ledger, settings and MCP.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProjectDecision {
    pub text: String,
    pub source: String,
    pub date: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProjectMemory {
    pub revision: u32,
    pub entries: Vec<ProjectDecision>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MemoryChange {
    pub revision: u32,
    pub index: Option<u32>,
    pub text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CheckpointAction {
    List,
    Save,
    Compare { point: String, latest: String },
    Fork { point: String, latest: String },
    Restore { point: String, latest: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckpointView {
    pub points: Vec<String>,
    pub diff: String,
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct QueueTask {
    pub brief: String,
    pub role: Role,
    pub after: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum QueueAction {
    Show,
    Start {
        token: String,
        minutes: u32,
        parallel: u32,
        tasks: Vec<QueueTask>,
    },
    Decline {
        token: String,
        worker: String,
    },
    Accept {
        token: String,
        worker: String,
    },
    Revoke {
        token: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum QueueState {
    Idle,
    Running,
    Revoked,
    Expired,
    Finished,
    Blocked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum JobState {
    Declined,
    Accepted,
    Waiting,
    Running,
    Done,
    Failed,
    Blocked,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct QueueJob {
    pub task: QueueTask,
    pub state: JobState,
    pub worker: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct QueueView {
    pub token: String,
    pub state: QueueState,
    pub jobs: Vec<QueueJob>,
    pub max_parallel: u32,
    pub message: String,
}

/// How to start one provider's ACP agent. Only the command line is provider specific.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDefinition {
    pub id: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Shown when the agent says it is not signed in.
    #[serde(default)]
    pub login_hint: Option<String>,
}

/// The `agents` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct AgentsSettings {
    /// Seconds an agent process may sit unused before Harness stops it.
    #[serde(default = "default_idle_stop_seconds")]
    #[ts(type = "number")]
    pub idle_stop_seconds: u64,
}

fn default_idle_stop_seconds() -> u64 {
    300
}

impl Default for AgentsSettings {
    fn default() -> Self {
        Self {
            idle_stop_seconds: default_idle_stop_seconds(),
        }
    }
}

/// The `resources` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ResourcesSettings {
    /// Spec 56: seconds between samples while the resources page is open.
    #[serde(default = "default_sample_seconds")]
    #[ts(type = "number")]
    pub sample_seconds: u64,
}

fn default_sample_seconds() -> u64 {
    2
}

impl Default for ResourcesSettings {
    fn default() -> Self {
        Self {
            sample_seconds: default_sample_seconds(),
        }
    }
}

/// What a row of the resources page is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ResourceKind {
    Harness,
    MainAgent,
    Worker,
}

/// Spec 56: one running process and what it uses.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ResourceRow {
    pub kind: ResourceKind,
    pub pid: u32,
    pub provider: Option<String>,
    pub thread: Option<String>,
    pub thread_title: Option<String>,
    pub worker: Option<String>,
    pub role: Option<Role>,
    #[ts(type = "number")]
    pub memory_bytes: u64,
    /// Share of one core since the previous sample; absent on the first.
    pub cpu_percent: Option<f32>,
}

/// One folder in the new-thread folder picker (spec 13, rev 6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FolderEntry {
    pub name: String,
    pub path: String,
    /// The folder is a Git repository: it has `.git`.
    pub repo: bool,
    /// The checked-out branch, when the folder is a repository on a branch.
    pub branch: Option<String>,
}

/// A folder and the folders in it, for the picker. With no `folder`, `folders` holds the
/// places to start from: the home folder and each drive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FolderListing {
    pub folder: Option<FolderEntry>,
    pub parent: Option<String>,
    pub folders: Vec<FolderEntry>,
}

/// Spec 56: the resources page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Resources {
    pub rows: Vec<ResourceRow>,
    #[ts(type = "number")]
    pub sample_seconds: u64,
}

/// What a thread is, kept beside its ledger.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadMeta {
    pub id: String,
    pub title: String,
    /// The provider of the main agent.
    pub provider: String,
    /// The project folder, if the thread has one.
    pub project: Option<String>,
    pub created_at: String,
    /// The agent's ACP session, once it has one, for `session/load` after a restart.
    pub session_id: Option<String>,
    /// The main agent's model Lucas picked; none keeps the provider's default.
    #[serde(default)]
    pub model: Option<String>,
    /// The thought level Lucas picked; none keeps the provider's default.
    #[serde(default)]
    pub thought_level: Option<String>,
    #[serde(default)]
    pub trust: Trust,
    /// Spec 61: pinned threads come first in their section.
    #[serde(default)]
    pub pinned: bool,
    /// Spec 61: an archived thread leaves the sidebar; its folder stays.
    #[serde(default)]
    pub archived: bool,
}

/// Where a thread stands in the sidebar (spec 61). The core works it out; the UI only shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum ThreadStatus {
    /// Verification has a documented obstacle. The run is still open.
    Blocked,
    /// Questions wait for Lucas's answer.
    Waiting,
    /// The last turn ended in an error, so nothing moves until Lucas steps in.
    Stuck,
    /// A turn or a worker runs.
    Running,
    /// Nothing runs and nothing waits.
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ActiveWorker {
    pub id: String,
    pub title: Option<String>,
    pub provider: String,
    pub model: Option<String>,
    pub state: WorkerState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PendingDecision {
    pub id: String,
    pub question: String,
    pub options: Vec<String>,
    pub recommended: Option<String>,
    pub review_in_thread: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConflictThread {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PathConflict {
    pub path: String,
    pub contract: bool,
    pub threads: Vec<ConflictThread>,
}

/// One row of the sidebar (spec 61).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRow {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub decisions: Option<Vec<PendingDecision>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub active_workers: Option<Vec<ActiveWorker>>,
    pub meta: ThreadMeta,
    pub status: ThreadStatus,
    /// Questions without an answer, for the waiting count.
    pub questions: u32,
    /// The time of the thread's last ledger line, or when it was made.
    pub last_activity: String,
    /// A done thread idle longer than `threads.foldDoneAfterHours`, folded away in the sidebar.
    pub older: bool,
}

/// How the window is drawn (spec 62), so the UI paints the background the window lacks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WindowShell {
    /// The desktop shows through the window, blurred (Acrylic on Windows 11).
    pub glass: bool,
    /// The window has no native frame, so the UI draws the window buttons.
    pub custom_frame: bool,
}

/// What Lucas picks when he starts a thread (spec 46, 47).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadChoice {
    pub model: Option<String>,
    pub thought_level: Option<String>,
    pub trust: Trust,
}

/// How much the main agent may do before Lucas says yes (spec 47).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Trust {
    /// Every change and every command waits for a yes.
    Ask,
    /// Commands matching `gate.confirmPatterns` wait.
    #[default]
    Standard,
    /// Nothing waits; the run rules still hold.
    Full,
}

/// The `settings` settings section: what changes to settings may touch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSettings {
    /// Keys `change_setting` refuses, with everything under them (spec 49).
    #[serde(default = "default_locked_keys")]
    pub locked_keys: Vec<String>,
    /// Keys the main agent may not change or undo, though Lucas may on the settings page, so an
    /// agent cannot loosen its own gate (spec 49, rev 6).
    #[serde(default = "default_agent_locked_keys")]
    pub agent_locked_keys: Vec<String>,
}

fn default_locked_keys() -> Vec<String> {
    vec!["updates".into(), "mcp".into()]
}

fn default_agent_locked_keys() -> Vec<String> {
    vec!["gate".into(), "roles.reviewerOtherProvider".into()]
}

impl Default for SettingsSettings {
    fn default() -> Self {
        Self {
            locked_keys: default_locked_keys(),
            agent_locked_keys: default_agent_locked_keys(),
        }
    }
}

/// Which settings file a change goes to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum SettingScope {
    /// `~/.harness/settings.json`.
    #[default]
    Global,
    /// The project's `.harness/settings.json`.
    Project,
}

/// One line of `~/.harness/settings-log.jsonl` (spec 50).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingChange {
    /// Counts from 1.
    #[ts(type = "number")]
    pub id: u64,
    pub at: String,
    /// The thread whose main agent made the change; none when Lucas made it.
    pub thread: Option<String>,
    pub scope: SettingScope,
    /// The settings file that changed.
    pub file: String,
    /// A dotted path such as `roles.builder.provider`.
    pub key: String,
    /// The value in the file before and after, as JSON; none when the file did not set it.
    pub before: Option<String>,
    pub after: Option<String>,
    pub reason: String,
    /// The change this one undoes.
    #[ts(type = "number | null")]
    pub undoes: Option<u64>,
}

/// A log line with what the settings page needs to offer Undo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LoggedChange {
    pub change: SettingChange,
    pub can_undo: bool,
    #[ts(type = "number | null")]
    pub undone_by: Option<u64>,
}

/// One key of the effective settings, as the settings page lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingValue {
    /// A dotted path such as `workers.maxParallel`.
    pub key: String,
    /// The value as JSON.
    pub value: String,
    /// The global file sets it; otherwise it is the default.
    pub in_file: bool,
    pub locked: bool,
}

/// Spec 53: what the settings page shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPage {
    pub global_file: String,
    pub log_file: String,
    pub values: Vec<SettingValue>,
    /// Newest first.
    pub log: Vec<LoggedChange>,
}

/// What a piece of media is, which decides how the thread shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum MediaKind {
    Image,
    Video,
    File,
}

/// Spec 68: one file on disk the thread shows: an image, a video or another file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    /// Absolute.
    pub path: String,
    pub kind: MediaKind,
    #[ts(type = "number")]
    pub bytes: u64,
}

/// Spec 68: media shown together under a message: a folder's images, or the files one message
/// named.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MediaGroup {
    /// The folder, when the message named one.
    pub folder: Option<String>,
    pub files: Vec<MediaFile>,
    /// How many images the folder holds; `files` lists at most `media.folderLimit` of them.
    pub total: u32,
}

/// Spec 68: one file's change, as a unified diff.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub added: u32,
    pub removed: u32,
    /// Lines starting with `+`, `-` or a space, with `@@` lines between hunks.
    pub patch: String,
}

/// The `media` settings section (spec 68).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MediaSettings {
    #[serde(default = "default_render_max_height")]
    pub render_max_height: u32,
    #[serde(default = "default_render_max_kb")]
    pub render_max_kb: u32,
    /// HTTPS hosts a visual reply may load scripts, styles and fonts from. Empty by default:
    /// public package CDNs serve anyone's code, and every request leaves the machine.
    /// Chart.js ships inside Harness.
    #[serde(default)]
    pub render_hosts: Vec<String>,
    /// Thumbnails in a row before "+N".
    #[serde(default = "default_thumbnails")]
    pub thumbnails: u32,
    /// The most images of one folder the thread lists.
    #[serde(default = "default_folder_limit")]
    pub folder_limit: u32,
    /// The largest file Lucas can attach to a message.
    #[serde(default = "default_attachment_max_mb")]
    pub attachment_max_mb: u32,
    /// Files other than images and videos that show as a row when a message names them.
    #[serde(default = "default_file_extensions")]
    pub file_extensions: Vec<String>,
    /// Maximum number of data rows shown in a CSV or TSV.
    #[serde(default = "default_table_rows")]
    pub table_rows: u32,
    /// Spec 70: pasted text with at least this many lines goes as a text file instead.
    #[serde(default = "default_paste_as_file_lines")]
    pub paste_as_file_lines: u32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShowHtml {
    pub title: String,
    pub html: Option<String>,
    pub path: Option<String>,
    pub height: Option<u32>,
}

fn default_render_max_height() -> u32 {
    1200
}

fn default_render_max_kb() -> u32 {
    512
}

fn default_paste_as_file_lines() -> u32 {
    40
}

fn default_thumbnails() -> u32 {
    4
}

fn default_folder_limit() -> u32 {
    200
}

fn default_attachment_max_mb() -> u32 {
    20
}

fn default_table_rows() -> u32 {
    5000
}

fn default_file_extensions() -> Vec<String> {
    [
        "pdf", "md", "html", "csv", "xlsx", "docx", "pptx", "zip", "txt", "log", "markdown", "htm",
        "tsv", "mp3", "wav", "m4a", "ogg", "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "jsonc",
        "yaml", "yml", "toml", "xml", "css", "scss", "rs", "py", "java", "c", "h", "cpp", "hpp",
        "cs", "go", "rb", "php", "sql", "sh", "ps1",
    ]
    .map(str::to_owned)
    .to_vec()
}

impl Default for MediaSettings {
    fn default() -> Self {
        Self {
            render_max_height: default_render_max_height(),
            render_max_kb: default_render_max_kb(),
            render_hosts: Vec::new(),
            thumbnails: default_thumbnails(),
            folder_limit: default_folder_limit(),
            attachment_max_mb: default_attachment_max_mb(),
            file_extensions: default_file_extensions(),
            table_rows: default_table_rows(),
            paste_as_file_lines: default_paste_as_file_lines(),
        }
    }
}

/// The `threads` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadsSettings {
    /// Maximum number of threads doing work at once, with at least one slot.
    #[serde(default = "default_parallel_threads")]
    pub max_parallel: u32,
    /// The trust level the new-thread page preselects.
    #[serde(default)]
    pub default_trust: Trust,
    /// Spec 61: hours a done thread stays in view before the sidebar folds it away.
    #[serde(default = "default_fold_done_after_hours")]
    #[ts(type = "number")]
    pub fold_done_after_hours: u64,
    /// Spec 69: the fewest milliseconds between two refreshes of the words the agent is writing.
    #[serde(default = "default_live_refresh_ms")]
    #[ts(type = "number")]
    pub live_refresh_ms: u64,
    /// Spec 69: a Windows notification when a thread waits for Lucas or finishes while the
    /// window is not in front.
    #[serde(default = "default_true")]
    pub notify: bool,
    /// Spec 70: a question with at most this many options can be answered from its
    /// notification, one button per option.
    #[serde(default = "default_notify_buttons")]
    pub notify_buttons: u32,
    /// Spec 70: messages, newest last, a new main agent reads when it takes over a thread.
    #[serde(default = "default_handover_messages")]
    pub handover_messages: u32,
    /// Spec 71: a running thread with no new step for this many minutes shows that it seems
    /// stuck, with Nudge and Stop. 0 turns it off.
    #[serde(default = "default_stall_minutes")]
    #[ts(type = "number")]
    pub stall_minutes: u64,
    #[serde(default = "default_failure_warning_count")]
    pub failure_warning_count: u32,
    /// Spec 73: characters of the thread a new main agent reads first (hand-over, Compact or a
    /// fresh session); `handoverMessages` still caps how many messages that is.
    #[serde(default = "default_handover_chars")]
    #[ts(type = "number")]
    pub handover_chars: u64,
    /// Spec 73: what Send does while a turn runs; Ctrl+Enter does the other.
    #[serde(default)]
    pub follow_up: FollowUp,
    /// Spec 73: when Lucas sends and the main agent's context is at least this full, in percent,
    /// it first goes on in a fresh session. 0 turns it off.
    #[serde(default = "default_fresh_at_percent")]
    pub fresh_at_percent: u32,
}

/// Spec 73: a message Lucas sends while a turn runs.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum FollowUp {
    /// It goes into the running turn, when the agent can take it; otherwise it waits.
    #[default]
    Steer,
    /// It waits and goes as the next turn.
    Queue,
}

fn default_handover_chars() -> u64 {
    24_000
}

fn default_fresh_at_percent() -> u32 {
    85
}

fn default_failure_warning_count() -> u32 {
    3
}

fn default_stall_minutes() -> u64 {
    10
}

fn default_live_refresh_ms() -> u64 {
    120
}

fn default_notify_buttons() -> u32 {
    3
}

fn default_handover_messages() -> u32 {
    30
}

fn default_fold_done_after_hours() -> u64 {
    24
}

fn default_parallel_threads() -> u32 {
    3
}

impl Default for ThreadsSettings {
    fn default() -> Self {
        Self {
            max_parallel: default_parallel_threads(),
            default_trust: Trust::default(),
            fold_done_after_hours: default_fold_done_after_hours(),
            live_refresh_ms: default_live_refresh_ms(),
            notify: true,
            notify_buttons: default_notify_buttons(),
            handover_messages: default_handover_messages(),
            stall_minutes: default_stall_minutes(),
            failure_warning_count: default_failure_warning_count(),
            handover_chars: default_handover_chars(),
            follow_up: FollowUp::default(),
            fresh_at_percent: default_fresh_at_percent(),
        }
    }
}

/// The `window` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WindowSettings {
    /// Spec 62: the see-through glass window on Windows 11. Off, the window is solid.
    #[serde(default = "default_true")]
    pub glass: bool,
}

fn default_true() -> bool {
    true
}

impl Default for WindowSettings {
    fn default() -> Self {
        Self { glass: true }
    }
}

/// A value an agent offers for a model or a thought level, from its `session/new` config
/// options.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ModelOption {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    Allowed,
    Blocked,
    Refused,
    /// Waiting for Lucas's answer on a card.
    Asked,
}

/// One thing that happened in a thread. The thread view is built from these and nothing else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ThreadEvent {
    TaskLinks {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        plan_revision: Option<u64>,
        links: Vec<TaskLink>,
    },
    Render {
        id: String,
        title: String,
        height: u32,
    },
    RenderLog {
        id: String,
        lines: Vec<String>,
    },
    SessionStarted {
        session_id: String,
        mode: Option<String>,
    },
    UserMessage {
        text: String,
        /// Spec 68: images and files Lucas attached; saved under `~/.harness/media`.
        #[serde(default)]
        attachments: Vec<MediaFile>,
    },
    AgentMessage {
        text: String,
    },
    AgentThought {
        text: String,
    },
    ToolCall {
        id: String,
        title: String,
        kind: String,
        status: String,
        /// Spec 68: the files the call changed, as the agent reported them.
        #[serde(default)]
        diffs: Vec<FileDiff>,
    },
    ToolCallUpdate {
        id: String,
        status: Option<String>,
        title: Option<String>,
        #[serde(default)]
        diffs: Vec<FileDiff>,
    },
    /// Spec 68: images, videos and files the agent's last message named or sent.
    Media {
        groups: Vec<MediaGroup>,
    },
    /// The agent's task list, as ACP plan entries.
    Plan {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        plan_revision: Option<u64>,
        entries: Vec<String>,
        /// Each entry's ACP status (`pending`, `in_progress`, `completed`), in the same order;
        /// empty in ledgers from before 0.4.2.
        #[serde(default)]
        statuses: Vec<String>,
    },
    /// The agent started a helper of its own (Claude's Agent tool) rather than a Harness worker.
    /// Its status follows the tool call with the same id.
    Subagent {
        id: String,
        title: String,
    },
    /// A permission request, client file access or MCP call the gate decided.
    Gate {
        rule: String,
        subject: String,
        decision: Decision,
        reason: String,
    },
    /// A Harness MCP tool call and a short account of its result.
    ToolUse {
        tool: String,
        arguments: String,
        result: String,
    },
    StageBegun {
        run: String,
        journey: String,
        stage: String,
    },
    RunEnded {
        run: String,
    },
    Card {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        plan_revision: Option<u64>,
        id: String,
        question: String,
        options: Vec<String>,
        /// A suggestion only. Approval requires an explicit answer.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recommended: Option<String>,
        /// Spec 71: a plan the agent proposes, one step per line, before any worker starts.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        steps: Vec<String>,
    },
    CardAnswer {
        id: String,
        answer: String,
        /// Spec 71: Harness gave the recommended answer because Lucas did not answer in time.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        auto: bool,
    },
    TurnEnded {
        stop_reason: String,
    },
    /// Spec 71: how full the agent's context is, as its `usage_update` says.
    Context {
        #[ts(type = "number")]
        used: u64,
        #[ts(type = "number")]
        size: u64,
    },
    /// Spec 71: Lucas compacted the thread: the main agent goes on in a fresh session that
    /// reads the latest messages first.
    Compacted {
        provider: String,
        /// Spec 73: Harness did it because the context was full when Lucas sent.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        auto: bool,
    },
    Usage {
        #[ts(type = "number")]
        input_tokens: u64,
        #[ts(type = "number")]
        output_tokens: u64,
    },
    Error {
        message: String,
    },
    /// The main agent delegated work; the worker waits for a free place.
    WorkerQueued {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        routing_reason: Option<String>,
        worker: String,
        role: Role,
        provider: String,
        /// Spec 59: what the worker does, in plain words, as the main agent named it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        /// Spec 59: the issue or plan unit the worker belongs to, if any.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        group: Option<String>,
    },
    /// A worker's session is up. `model` is what it runs on when the agent says so.
    WorkerStarted {
        worker: String,
        role: Role,
        provider: String,
        model: Option<String>,
        /// Whether Harness could set the model the role asks for.
        model_set: bool,
    },
    WorkerFinished {
        worker: String,
        state: WorkerState,
        report: String,
        /// Files a builder changed in its worktree, relative to the project.
        #[serde(default)]
        files: Vec<String>,
    },
    /// Spec 51: a setting changed from this thread, by its main agent or by Lucas's Undo.
    SettingChanged {
        change: SettingChange,
    },
    /// Spec 70: Lucas gave the thread another main agent; it starts a new session.
    MainAgentChanged {
        from: String,
        to: String,
    },
    /// Spec 73: a message Lucas sent into the running turn.
    Steered {
        text: String,
        #[serde(default)]
        attachments: Vec<MediaFile>,
    },
}

/// Where a worker is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum WorkerState {
    /// Waiting for a free place under `workers.maxParallel`.
    Queued,
    Running,
    Done,
    Failed,
    Stopped,
}

impl WorkerState {
    pub fn finished(self) -> bool {
        matches!(
            self,
            WorkerState::Done | WorkerState::Failed | WorkerState::Stopped
        )
    }
}

/// A worker as `wait_workers` reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WorkerStatus {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub routing_reason: Option<String>,
    pub id: String,
    pub role: Role,
    pub provider: String,
    /// The model the role asks for, if any.
    pub model: Option<String>,
    /// The model the session ran on, when the agent says.
    #[serde(default)]
    pub ran_on: Option<String>,
    /// Whether Harness could set the model the role asks for.
    #[serde(default)]
    pub model_set: bool,
    pub state: WorkerState,
    /// The worker's last message, once it finished; the reason, when it failed.
    pub report: Option<String>,
    /// Files the worker changed, relative to the project.
    pub files: Vec<String>,
    #[ts(type = "number")]
    pub input_tokens: u64,
    #[ts(type = "number")]
    pub output_tokens: u64,
}

/// A ledger line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LedgerEntry {
    /// Counts from 1 in each thread.
    #[ts(type = "number")]
    pub seq: u64,
    pub at: String,
    /// The worker whose session this came from; none for the main agent and Harness itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub worker: Option<String>,
    pub event: ThreadEvent,
}

/// The `updates` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettings {
    /// URL of the update manifest: by default the latest GitHub release's `latest.json`. An
    /// empty string, or null, turns update checks off.
    #[serde(default = "default_endpoint")]
    pub endpoint: Option<String>,
    /// Seconds the app is open before it checks for an update.
    #[serde(default = "default_check_delay_seconds")]
    #[ts(type = "number")]
    pub check_delay_seconds: u64,
}

fn default_check_delay_seconds() -> u64 {
    600
}

fn default_endpoint() -> Option<String> {
    Some(
        "https://github.com/sockulags/agent-os-harness/releases/latest/download/latest.json".into(),
    )
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self {
            endpoint: default_endpoint(),
            check_delay_seconds: default_check_delay_seconds(),
        }
    }
}

/// Harness's settings file, `settings.json` in the Harness home folder. Every section and value
/// is optional; missing ones take their defaults.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub agents: AgentsSettings,
    #[serde(default)]
    pub probe: ProbeSettings,
    #[serde(default)]
    pub updates: UpdateSettings,
    #[serde(default)]
    pub mcp: McpSettings,
    #[serde(default)]
    pub agent_os: AgentOsSettings,
    #[serde(default)]
    pub gate: GateSettings,
    #[serde(default)]
    pub roles: RolesSettings,
    #[serde(default)]
    pub workers: WorkersSettings,
    #[serde(default)]
    pub checks: ChecksSettings,
    #[serde(default)]
    pub threads: ThreadsSettings,
    #[serde(default)]
    pub settings: SettingsSettings,
    #[serde(default)]
    pub resources: ResourcesSettings,
    #[serde(default)]
    pub window: WindowSettings,
    #[serde(default)]
    pub media: MediaSettings,
    /// Spec 63: the models the pickers offer and the reasoning level, by provider.
    #[serde(default)]
    pub pickers: std::collections::BTreeMap<String, ProviderPicker>,
    /// Extra MCP servers handed to the main agent and to the roles each entry names.
    #[serde(default)]
    pub mcp_servers: Vec<ExtraMcpServer>,
}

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

/// A worker's kind of task, as the agent-os beta's `roles.md` names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Reader,
    Builder,
    Verifier,
    Reviewer,
    Judge,
}

impl Role {
    pub const ALL: [Role; 5] = [
        Role::Reader,
        Role::Builder,
        Role::Verifier,
        Role::Reviewer,
        Role::Judge,
    ];

    /// The name the beta uses, also the file name under `workers/`.
    pub fn name(self) -> &'static str {
        match self {
            Role::Reader => "reader",
            Role::Builder => "builder",
            Role::Verifier => "verifier",
            Role::Reviewer => "reviewer",
            Role::Judge => "judge",
        }
    }

    pub fn from_name(name: &str) -> Option<Role> {
        Role::ALL.into_iter().find(|role| role.name() == name)
    }
}

/// Where one role runs. Both fields are optional: no provider means the main agent's provider,
/// no model means the provider's default.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RoleSetting {
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

/// The `roles` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RolesSettings {
    /// An explicit list also defines fallback order. Empty blocks all providers.
    #[serde(default)]
    pub allowed_providers: Option<Vec<String>>,
    #[serde(default)]
    pub reader: Option<RoleSetting>,
    #[serde(default)]
    pub builder: Option<RoleSetting>,
    #[serde(default)]
    pub verifier: Option<RoleSetting>,
    #[serde(default)]
    pub reviewer: Option<RoleSetting>,
    #[serde(default)]
    pub judge: Option<RoleSetting>,
    /// A reviewer may not run on the provider of a builder in the same run.
    #[serde(default = "yes")]
    pub reviewer_other_provider: bool,
}

fn yes() -> bool {
    true
}

impl Default for RolesSettings {
    fn default() -> Self {
        Self {
            allowed_providers: None,
            reader: None,
            builder: None,
            verifier: None,
            reviewer: None,
            judge: None,
            reviewer_other_provider: true,
        }
    }
}

impl RolesSettings {
    pub fn get(&self, role: Role) -> Option<&RoleSetting> {
        match role {
            Role::Reader => self.reader.as_ref(),
            Role::Builder => self.builder.as_ref(),
            Role::Verifier => self.verifier.as_ref(),
            Role::Reviewer => self.reviewer.as_ref(),
            Role::Judge => self.judge.as_ref(),
        }
    }
}

/// The `workers` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WorkersSettings {
    #[serde(default = "default_recommendation_samples")]
    pub recommendation_samples: u32,
    /// Workers running at once; more wait in a queue.
    #[serde(default = "default_max_parallel")]
    pub max_parallel: u32,
    /// Longest wait inside one `wait_workers` call. Below the shortest provider tool timeout.
    #[serde(default = "default_wait_seconds")]
    #[ts(type = "number")]
    pub wait_seconds: u64,
    /// Keep builders' worktrees after the run ends.
    #[serde(default)]
    pub keep_worktrees: bool,
}

fn default_recommendation_samples() -> u32 {
    5
}

fn default_max_parallel() -> u32 {
    2
}

fn default_wait_seconds() -> u64 {
    45
}

impl Default for WorkersSettings {
    fn default() -> Self {
        Self {
            recommendation_samples: default_recommendation_samples(),
            max_parallel: default_max_parallel(),
            wait_seconds: default_wait_seconds(),
            keep_worktrees: false,
        }
    }
}

/// The `checks` settings section, usually set in a repository's `.harness/settings.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ChecksSettings {
    /// Check name to the shell command `run_check` runs in the project folder.
    #[serde(default)]
    pub commands: BTreeMap<String, String>,
    /// Lines of output `run_check` returns; the whole output is in the evidence folder.
    #[serde(default = "default_tail_lines")]
    pub tail_lines: u32,
}

fn default_tail_lines() -> u32 {
    40
}

impl Default for ChecksSettings {
    fn default() -> Self {
        Self {
            commands: BTreeMap::new(),
            tail_lines: default_tail_lines(),
        }
    }
}

/// One `run_check` in a run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CheckRun {
    pub name: String,
    pub command: String,
    /// The output file, relative to the project.
    pub log: String,
    /// None while it runs, or when it could not start.
    pub exit_code: Option<i32>,
    pub started_at: String,
}

/// `.agent-os/evidence/<run>/harness.json`: who worked on the run and which checks ran.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub run: String,
    pub main_provider: String,
    pub workers: Vec<WorkerStatus>,
    pub checks: Vec<CheckRun>,
}

/// Where a role runs in one thread, after settings and the main agent's provider.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RoleAssignment {
    pub role: Role,
    pub provider: String,
    pub model: Option<String>,
    /// The provider's reasoning level from the pickers (spec 63), once Harness has looked it up.
    #[serde(default)]
    pub thought_level: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ModelRecommendation {
    pub model: String,
    pub completed: u32,
    pub attempts: u32,
    pub alternative: String,
    pub other_completed: u32,
    pub other_attempts: u32,
}

/// A role's next assignment in the open session. A blocked role has a reason and no assignment.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRoute {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub recommendation: Option<ModelRecommendation>,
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
}

/// The `gate` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct GateSettings {
    /// Shell commands matching one of these patterns (regular expressions, case ignored) wait
    /// for Lucas's yes, whatever the agent's mode.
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
    /// turn; Lucas's later answer then arrives as his next message. Agents drop a tool call
    /// they wait on for long (Claude Code's HTTP MCP calls give up after about a minute).
    #[serde(default = "default_question_wait_seconds")]
    pub question_wait_seconds: u64,
    /// Workers may ask Lucas through `ask_user`; the card names the worker. Off, a worker
    /// makes the choice it can undo and reports instead, as the beta's `worker.md` says.
    #[serde(default = "yes")]
    pub worker_questions: bool,
    /// The main agent only orchestrates: the gate refuses its own edits to the project's code,
    /// so the work goes to builders and its context stays short. Evidence and plans it may
    /// still write. Spec 72: one of the run rules, which hold at trust Ask me only.
    #[serde(default = "yes")]
    pub orchestrate_only: bool,
    /// Spec 71: the main agent proposes its plan with `propose_plan`, and no worker but a
    /// reader starts until Lucas approved it. Spec 72: one of the run rules, which hold at
    /// trust Ask me only.
    #[serde(default = "yes")]
    pub plan_first: bool,
    /// Independent reviews in a row that send required fixes back to the main agent without
    /// Lucas writing. Past this the thread stops as blocked and waits for him, so two agents
    /// that keep disagreeing cannot spend quota all night.
    #[serde(default = "default_review_rounds")]
    pub review_rounds: u32,
}

/// Where a command starts: the start of the line, after a separator or `$(`, or after the
/// (maybe quoted) script of a shell wrapper (`bash -lc`, `pwsh -Command`, `cmd /c`), then any `sudo`, `env`
/// or `NAME=value` in front. Patterns begin here so a word in an argument does not count.
const COMMAND_START: &str = r#"(?:^|[;&|(\n`]|\$\(|\s(?:-l?c|-Command|/c)\s+['"]?)\s*(?:(?:sudo|env|nohup|time)\s+|\w+=\S*\s+)*"#;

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

fn default_confirm_patterns() -> Vec<String> {
    let mut patterns = at_command_start(&[
        r"git(?:\s+-C\s+\S+)?\s+merge(?:\s|$)",
        r"git(?:\s+-C\s+\S+)?\s+push\b[^;&|\n]*(?:--force\b|--force-with-lease\b|\s-f\b|\s\+\S)",
        r"gh\s+pr\s+(?:merge|create|comment|edit|close|reopen|review)\b",
        r"gh\s+issue\s+(?:create|comment|edit|close|reopen|delete)\b",
        r"gh\s+release\s+(?:create|delete|edit|upload)\b",
        r"gh\s+workflow\s+run\b",
        r"gh\s+api\b[^;&|\n]*(?:\bmerge\b|\s-X\s*(?:POST|PUT|PATCH|DELETE)\b|\s--method\s+(?:POST|PUT|PATCH|DELETE)\b|\s-[fF]\s)",
        r"(?:npm|pnpm|yarn|cargo|gem|poetry|uv)\s+publish\b",
        r"(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:deploy|release)\b",
        r"twine\s+upload\b",
        r"dotnet\s+nuget\s+push\b",
        r"(?:vercel|netlify|flyctl|fly|firebase|wrangler)\b[^;&|\n]*\bdeploy\b",
        r"vercel\b[^;&|\n]*\s--prod\b",
        r"(?:terraform|pulumi)\s+(?:apply|up|destroy)\b",
        r"kubectl\s+(?:apply|delete|rollout)\b",
        r"helm\s+(?:install|upgrade|uninstall)\b",
        r"rm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-r\s+-f|-f\s+-r)",
        r"(?:Remove-Item|rd|rmdir)\b[^;&|\n]*\s(?:-Recurse|/s)\b",
        r"(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^;&|\n]*(?:\s-X\s*(?:POST|PUT|PATCH|DELETE)\b|\s--request\s+(?:POST|PUT|PATCH|DELETE)\b|\s--data\b|\s-d\s|\s--post-data\b|\s-Method\s+(?:Post|Put|Patch|Delete)\b)",
        r"(?:sendmail|mail|mailx|Send-MailMessage)\b",
    ]);
    // SQL runs inside a client's arguments, so these two cannot be tied to where a command starts.
    patterns.extend([
        r"\b(?:drop|truncate)\s+(?:table|database|schema)\b".to_owned(),
        r"\bdelete\s+from\b".to_owned(),
    ]);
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

/// One line of the thread view: the ledger with each tool call folded into one item and each
/// card joined with its answer. The core builds it; the UI only renders it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ThreadItem {
    Render {
        id: String,
        title: String,
        height: u32,
        at: String,
    },
    User {
        text: String,
        attachments: Vec<MediaFile>,
        /// When it was sent (the ledger's time), shown on hover.
        at: String,
        /// Spec 73: it went into a running turn.
        steered: bool,
    },
    Agent {
        text: String,
        at: String,
        /// Spec 68: what the message named or sent, shown under it.
        media: Vec<MediaGroup>,
        /// Spec 68: on a turn's last message, the files the turn changed.
        diffs: Vec<FileDiff>,
    },
    Thought {
        text: String,
    },
    Tool {
        id: String,
        title: String,
        kind: String,
        status: String,
        /// Spec 68: files the call changed; the turn's last message shows them all.
        diffs: Vec<FileDiff>,
    },
    HarnessTool {
        tool: String,
        arguments: String,
        result: String,
    },
    /// The steps between two messages, folded: `summary` counts them.
    Activity {
        summary: String,
        steps: Vec<ThreadItem>,
    },
    /// Spec 45 rev 6: a finished turn's work, folded under one line above its last message.
    Turn {
        summary: String,
        items: Vec<ThreadItem>,
        /// Spec 70: how long the turn ran and what it spent, when the ledger knows.
        #[ts(type = "number | null")]
        seconds: Option<u64>,
        #[ts(type = "number")]
        input_tokens: u64,
        #[ts(type = "number")]
        output_tokens: u64,
    },
    /// Spec 70: from here on the thread has another main agent.
    AgentChanged {
        from: String,
        to: String,
    },
    Gate {
        rule: String,
        subject: String,
        decision: Decision,
        reason: String,
    },
    Stage {
        run: String,
        journey: String,
        stage: String,
    },
    RunEnded {
        run: String,
    },
    Card {
        id: String,
        question: String,
        options: Vec<String>,
        answer: Option<String>,
        /// Spec 69: Lucas closed it without answering.
        dismissed: bool,
        /// Spec 71: when it was asked.
        at: String,
        /// Spec 71: the option the agent recommends.
        recommended: Option<String>,
        /// Spec 71: a proposed plan's steps; empty for a plain question.
        steps: Vec<String>,
        /// Spec 71: Harness answered with the recommendation after Lucas's time ran out.
        auto: bool,
    },
    /// Spec 71: the main agent went on in a fresh session from here.
    Compacted {
        provider: String,
        /// Spec 73: Harness did it because the context was full.
        auto: bool,
    },
    TurnEnded {
        stop_reason: String,
    },
    Error {
        message: String,
    },
    /// Spec 51: a settings change, with Undo until a later change in this thread undoes it.
    Setting {
        change: SettingChange,
        #[ts(type = "number | null")]
        undone_by: Option<u64>,
    },
}

/// One worker in the thread view: its row, and its own transcript built like the main one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WorkerRow {
    #[serde(default)]
    pub can_restart: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub restart_provider: Option<String>,
    #[serde(default)]
    pub restart_models: Vec<ModelOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub routing_reason: Option<String>,
    pub id: String,
    pub role: Role,
    pub provider: String,
    /// What the worker does, in plain words; none when the main agent gave no title.
    pub title: Option<String>,
    /// The issue or plan unit it belongs to; workers with the same group show under one row.
    pub group: Option<String>,
    /// The model the session ran on, when the agent says.
    pub model: Option<String>,
    pub model_set: bool,
    pub state: WorkerState,
    /// The worker's last message, or why it failed or stopped.
    pub report: Option<String>,
    /// Files a builder changed, relative to the project.
    pub files: Vec<String>,
    pub items: Vec<ThreadItem>,
    /// Spec 70: the step a running worker is on, or its latest words.
    pub now: Option<String>,
    #[ts(type = "number")]
    pub input_tokens: u64,
    #[ts(type = "number")]
    pub output_tokens: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct TaskLink {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GraphNode {
    pub task: TaskLink,
    pub owner: Option<String>,
    pub status: String,
    pub waiting: Vec<String>,
    pub retry: bool,
}

/// One step of the main agent's task list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub text: String,
    pub status: StepStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum StepStatus {
    Pending,
    InProgress,
    Completed,
}

impl StepStatus {
    /// From an ACP plan or tool call status; anything unknown is pending.
    pub fn from_acp(status: &str) -> Self {
        match status {
            "in_progress" | "inProgress" => Self::InProgress,
            "completed" => Self::Completed,
            _ => Self::Pending,
        }
    }
}

/// A helper the main agent started with its own tool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SubagentRow {
    pub id: String,
    pub title: String,
    pub status: StepStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RepeatedFailure {
    pub title: String,
    pub count: u32,
    pub worker: Option<String>,
}

/// Everything the thread view shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadView {
    /// This thread works in its own persistent checkout.
    pub isolated_worktree: bool,
    /// Only available while the accepted patch still belongs to the open session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub undo_builder: Option<String>,
    pub render_max_height: u32,
    pub meta: ThreadMeta,
    pub items: Vec<ThreadItem>,
    /// The main agent's latest task list.
    pub plan: Vec<PlanStep>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub graph: Option<Vec<GraphNode>>,
    /// Helpers the main agent started with its own tool, outside Harness's workers.
    pub subagents: Vec<SubagentRow>,
    /// The workers of every run in the thread, in the order they were delegated.
    pub workers: Vec<WorkerRow>,
    pub run: RunState,
    /// A turn is running: Lucas can stop it, or send messages that wait in `queued`.
    pub turn_running: bool,
    /// Lucas's messages sent during the running turn; the next turn takes them together.
    pub queued: Vec<String>,
    /// Spec 68: how many thumbnails a row of images shows before "+N" (`media.thumbnails`).
    pub thumbnails: u32,
    #[ts(type = "number")]
    pub input_tokens: u64,
    #[ts(type = "number")]
    pub output_tokens: u64,
    /// Spec 69: what the main agent is writing or thinking now, before it reaches the ledger.
    pub live: Option<LiveText>,
    /// Spec 69: the step the unfinished turn is on, in a few words.
    pub now: Option<String>,
    /// Spec 69: when the unfinished turn began (Lucas's message), for its running time.
    pub turn_started_at: Option<String>,
    /// Number of data rows shown in file previews.
    pub table_rows: u32,
    /// Spec 70: pasted text this many lines long goes as a file (`media.pasteAsFileLines`).
    pub paste_as_file_lines: u32,
    /// Spec 71: how full the main agent's context is, when its provider says.
    pub context: Option<ContextUse>,
    /// Spec 71: Harness closed in the middle of a turn or of running workers; Continue picks
    /// the work up.
    pub interrupted: bool,
    /// Spec 71: the latest line in the ledger, of the main agent or a worker.
    pub last_activity_at: Option<String>,
    /// Spec 71: the thread runs but nothing happened for `threads.stallMinutes`.
    pub stalled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub repeated_failure: Option<RepeatedFailure>,
    /// Spec 73: what Send does while the turn runs (`threads.followUp`); Ctrl+Enter does the
    /// other.
    pub follow_up: FollowUp,
}

/// Spec 71: tokens in the main agent's context, of the window's size.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ContextUse {
    #[ts(type = "number")]
    pub used: u64,
    #[ts(type = "number")]
    pub size: u64,
}

/// Spec 69: words on their way, joined from the agent's chunks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LiveText {
    /// Thinking rather than the reply.
    pub thought: bool,
    pub text: String,
}

/// Spec 70: a playbook the composer offers as `/name`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct PlaybookCommand {
    pub name: String,
    /// The playbook's first heading.
    pub description: String,
}

/// Spec 69: the `thread-live` event: a thread's words on their way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadLive {
    pub id: String,
    pub live: LiveText,
}

/// A provider as the new-thread picker offers it for main agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MainAgentChoice {
    pub provider: String,
    /// False when the probe found its command missing: the new-thread picker leaves it out.
    pub installed: bool,
    pub available: bool,
    /// Why it cannot be picked, when it cannot.
    pub reason: Option<String>,
    /// The mode its write turns run in, from the probe.
    pub mode: Option<String>,
    /// The models the probe saw it offer, and its default.
    pub models: Vec<ModelOption>,
    pub default_model: Option<String>,
    /// The thought levels the probe saw it offer, and its default.
    pub thought_levels: Vec<ModelOption>,
    pub default_thought_level: Option<String>,
    /// Spec 63: every model the probe saw, for the Providers page; `models` holds the ones
    /// Lucas keeps in the pickers.
    pub all_models: Vec<ModelOption>,
    /// Spec 63: the provider's own thought level Lucas set for it, used by every thread and
    /// worker on it; none keeps the provider's default.
    pub reasoning: Option<String>,
}

/// Spec 63: what the pickers offer for one provider (`pickers.<provider>` in settings).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPicker {
    /// The models to offer; empty offers every model the probe saw.
    #[serde(default)]
    pub models: Vec<String>,
    /// The provider's own thought level for every thread and worker on it.
    #[serde(default)]
    pub reasoning: Option<String>,
}

/// Where a thread's run stands, as the gate sees it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum RunPhase {
    /// The thread started a run that has not begun: no file may change yet.
    #[default]
    Open,
    Begun,
    Ended,
}

/// A turn may stop without approving or ending its run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunBlock {
    /// A legacy review requested changes without recording the reviewed scope.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub refresh_review: Option<bool>,
    pub reason: String,
    pub needs_review: bool,
    pub worker: Option<String>,
    pub review_state: Option<WorkerState>,
    pub pull_request: Option<String>,
}

/// The gate's state for one thread. It is saved with the thread so a restart continues it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct RunState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub blocked: Option<RunBlock>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub review_stamp: Option<String>,
    /// A user hold survives process restarts and is separate from the pause playbook.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub user_paused: Option<bool>,
    pub phase: RunPhase,
    /// Observable outcome supplied to begin_stage, preserved across handovers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub acceptance: Option<String>,
    /// The latest reason this run could not finish verification.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub quality_issue: Option<String>,
    /// Commit before the first change in this run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub base_commit: Option<String>,
    pub run: Option<String>,
    pub journey: Option<String>,
    pub stage: Option<String>,
    pub stages: Vec<String>,
    pub baseline: Option<String>,
    pub paused: bool,
    /// The agent has written its task list.
    pub tasks: bool,
    /// The working tree's stamp when the run opened, and when it began.
    pub opened_stamp: Option<String>,
    pub begun_stamp: Option<String>,
    /// A file edit the gate let through after the run began.
    pub edited: bool,
    /// Milliseconds since the epoch of the last change the gate saw.
    #[ts(type = "number | null")]
    pub last_change_ms: Option<u64>,
    /// The agent asked to end the run.
    pub ending: bool,
    /// Work skill files read with `read_playbook` in this run.
    #[serde(default)]
    pub read: Vec<String>,
    /// A reviewer worker was started in this run.
    #[serde(default)]
    pub reviewer_started: bool,
    /// An independent worker returned a review in this run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reviewer_completed: Option<bool>,
    /// The latest reviewer owns the verdict until a fresh review replaces it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub review_worker: Option<String>,
    /// A report is input to the lead once, even across a restart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub delivered_review: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub review_requires_changes: Option<bool>,
    /// Spec 71: Lucas approved the plan the agent proposed in this run.
    #[serde(default)]
    pub plan_approved: bool,
    #[serde(default)]
    #[ts(type = "number")]
    pub plan_revision: u64,
    /// Follow-up prompts sent in a row for unmet rules.
    pub follow_ups: u32,
}

/// The `mcp` settings section: Harness's own MCP server for agents.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct McpSettings {
    /// Port on 127.0.0.1; 0 lets the system pick a free one.
    #[serde(default)]
    pub port: u16,
}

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

/// The `probe` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProbeSettings {
    /// Exact model id for each provider's probe. Never fall back to another model.
    #[serde(default)]
    pub models: BTreeMap<String, String>,
    /// Longest wait for one prompt to finish.
    #[serde(default = "default_turn_timeout_seconds")]
    #[ts(type = "number")]
    pub turn_timeout_seconds: u64,
    /// Longest wait for the first streamed output before the cancel check cancels anyway.
    #[serde(default = "default_first_output_seconds")]
    #[ts(type = "number")]
    pub first_output_seconds: u64,
    /// Longest wait for a prompt to end after `session/cancel`.
    #[serde(default = "default_cancel_timeout_seconds")]
    #[ts(type = "number")]
    pub cancel_timeout_seconds: u64,
}

fn default_turn_timeout_seconds() -> u64 {
    180
}

fn default_first_output_seconds() -> u64 {
    5
}

fn default_cancel_timeout_seconds() -> u64 {
    15
}

impl Default for ProbeSettings {
    fn default() -> Self {
        Self {
            models: BTreeMap::new(),
            turn_timeout_seconds: default_turn_timeout_seconds(),
            first_output_seconds: default_first_output_seconds(),
            cancel_timeout_seconds: default_cancel_timeout_seconds(),
        }
    }
}

/// The nine probe checks, in the order the matrix shows them.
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
}

impl CheckId {
    pub const ALL: [CheckId; 9] = [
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum VersionAction {
    Background,
    Sync,
    Pin,
    Unpin,
    Activate,
    Rollback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum VersionState {
    Current,
    Pending,
    Verified,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderVersion {
    pub provider: String,
    pub active: Option<String>,
    pub target: String,
    pub previous: Option<String>,
    pub pinned: bool,
    pub can_pin: bool,
    pub state: VersionState,
    pub problem: Option<String>,
}

/// What the probe found for one provider.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProviderReport {
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub launch_id: Option<String>,
    pub command: String,
    pub status: ProviderStatus,
    pub status_detail: String,
    /// Adapter name and version from `initialize`.
    pub agent: Option<String>,
    pub protocol_version: Option<u16>,
    pub load_session: bool,
    pub modes: Vec<String>,
    /// The agent mode in which the gate saw and stopped the refused write. Harness must run
    /// write turns in this mode. Absent when no mode let the gate stop it.
    pub gate_mode: Option<String>,
    /// The models `session/new` offered, and the one it started on.
    #[serde(default)]
    pub models: Vec<ModelOption>,
    #[serde(default)]
    pub default_model: Option<String>,
    /// The thought levels (reasoning effort) `session/new` offered, and its default.
    #[serde(default)]
    pub thought_levels: Vec<ModelOption>,
    #[serde(default)]
    pub default_thought_level: Option<String>,
    pub checks: Vec<CheckResult>,
    #[ts(type = "number | null")]
    pub peak_memory_bytes: Option<u64>,
    #[ts(type = "number | null")]
    pub cpu_time_ms: Option<u64>,
}

/// The dated result of one `harness probe` run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityMatrix {
    pub date: String,
    pub os: String,
    pub harness_version: String,
    pub providers: Vec<ProviderReport>,
}

/// One reading of an agent process's resource use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSample {
    pub provider: String,
    pub pid: u32,
    #[ts(type = "number")]
    pub memory_bytes: u64,
    /// CPU time the process has used since it started.
    #[ts(type = "number")]
    pub cpu_time_ms: u64,
    /// Share of one core used since the previous sample; absent on the first sample.
    pub cpu_percent: Option<f32>,
}

/// Review of one thread's current run. The working tree may also contain human edits.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ThreadReview {
    pub run: Option<String>,
    pub scope: String,
    pub files: Vec<String>,
    pub diff: String,
    pub summary: Option<String>,
    pub claims: Vec<ReviewClaim>,
    pub decisions: Vec<String>,
    pub reviews: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ReviewClaim {
    pub claim: String,
    pub verdict: String,
    pub check: String,
    pub artifacts: Vec<ReviewArtifact>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReviewArtifact {
    pub path: String,
    pub side: EvidenceSide,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum EvidenceSide {
    Before,
    After,
    Log,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", content = "content", rename_all = "camelCase")]
pub enum ArtifactPreview {
    Text(String),
    Image(String),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_auto_answer_preferences_are_ignored_and_not_offered() {
        let settings: ThreadsSettings =
            serde_json::from_str(r#"{"autoAnswerMinutes": 1, "stallMinutes": 8}"#).unwrap();
        assert_eq!(settings.stall_minutes, 8);
        let visible = serde_json::to_value(settings).unwrap();
        assert!(visible.get("autoAnswerMinutes").is_none());
    }

    #[test]
    fn agents_settings_default_when_missing() {
        let parsed: AgentsSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed.idle_stop_seconds, 300);
        let parsed: AgentsSettings = serde_json::from_str(r#"{"idleStopSeconds":5}"#).unwrap();
        assert_eq!(parsed.idle_stop_seconds, 5);
    }
}
