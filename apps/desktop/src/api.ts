import type { ChangeList } from "./contracts/ChangeList";
import type { FilePatch } from "./contracts/FilePatch";
import type { ViewerRequest } from "./contracts/ViewerRequest";
import type { ViewerAnnotation } from "./contracts/ViewerAnnotation";
import { listReader } from "./threadList";
import { threadReader } from "./threadUpdates";
import { savedOpening } from "./pages/earlierHistory";
import { loadFiles, recoverNew } from "./pages/composeState";
import type { WaitingMessage } from "./contracts/WaitingMessage";
import type { IssueHit } from "./contracts/IssueHit";
import type { RepositoryPulls } from "./contracts/RepositoryPulls";
import type { ProjectGit } from "./contracts/ProjectGit";
import type { ProjectIssue } from "./contracts/ProjectIssue";
import type { ReviewedPull } from "./contracts/ReviewedPull";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { SpeechEvent } from "./contracts/SpeechEvent";
import type { SpeechApi } from "./pages/listening"; import { styleCalls } from "./slides/styleCalls";
import type { PairingCode } from "./contracts/PairingCode";
import type { RemoteStatus } from "./contracts/RemoteStatus";
import { type Host, inTauri, tauriHost } from "./host";

import type { Automations } from "./contracts/Automations";
import type { ScheduleDraft } from "./contracts/ScheduleDraft";
import type { AppHealth } from "./contracts/AppHealth";
import type { ExtraMcpServer } from "./contracts/ExtraMcpServer";
import type { CopyChanges } from "./contracts/CopyChanges";
import type { StorageUse } from "./contracts/StorageUse";
import { type BackupApi, backupApi } from "./backupApi";
export type { BackupApi };
import type { ArtifactPreview } from "./contracts/ArtifactPreview";
import type { ProviderUsage } from "./contracts/ProviderUsage";
import type { TokenSummary } from "./contracts/TokenSummary";
import type { ProviderVersion } from "./contracts/ProviderVersion";
import type { VersionAction } from "./contracts/VersionAction";
import type { SkillInfo } from "./contracts/SkillInfo";
import type { SkillChange } from "./contracts/SkillChange";
import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";
import type { FolderEntry } from "./contracts/FolderEntry";
import type { FolderListing } from "./contracts/FolderListing";
import type { MainAgentChoice } from "./contracts/MainAgentChoice";
import type { MediaFile } from "./contracts/MediaFile";
import type { Resources } from "./contracts/Resources";
import type { SettingField } from "./contracts/SettingField";
import type { SettingsPage } from "./contracts/SettingsPage";
import type { ThinkContext } from "./contracts/ThinkContext";
import type { ThinkReply } from "./contracts/ThinkReply";
import type { ThreadHit } from "./contracts/ThreadHit";
import type { ThreadRow } from "./contracts/ThreadRow";
import type { ThreadLive } from "./contracts/ThreadLive";
import type { ThreadView } from "./contracts/ThreadView";
import type { CheckpointAction } from "./contracts/CheckpointAction";
import type { CheckpointView } from "./contracts/CheckpointView";
import type { PathConflict } from "./contracts/PathConflict";
import type { MemoryChange } from "./contracts/MemoryChange";
import type { MapChoice } from "./contracts/MapChoice";
import type { MapStatus } from "./contracts/MapStatus";
import type { ProjectMemory } from "./contracts/ProjectMemory";
import type { ProjectContext } from "./contracts/ProjectContext";
import type { Role } from "./contracts/Role";
import type { ThreadReview } from "./contracts/ThreadReview";
import type { ThreadChoice } from "./contracts/ThreadChoice";
import type { Trust } from "./contracts/Trust";
import type { Project } from "./contracts/Project";
import type { ProjectAway } from "./contracts/ProjectAway";
import type { ProjectFile } from "./contracts/ProjectFile";
import type { ProjectAnswer } from "./contracts/ProjectAnswer";
import type { ProjectDraft } from "./contracts/ProjectDraft";
import type { ProjectList } from "./contracts/ProjectList";
import type { WindowShell } from "./contracts/WindowShell";
import type { PushAccess } from "./remote/push";

/** What the UI needs from the Rust core. Tests and the browser preview pass their own. */
export interface Api {
  appVersion(): Promise<string>;
  openViewer?(request: ViewerRequest): Promise<void>;
  viewerAnnotation?(file: MediaFile, note: string): Promise<void>;
  onViewerAnnotation?(callback: (annotation: ViewerAnnotation) => void): () => void;
  geminiAccount?(signIn: boolean): Promise<string>;
  providerVersions?(): Promise<ProviderVersion[]>;
  /** The account usage read so far. Starts no process. */
  providerUsage?(): Promise<ProviderUsage[]>;
  tokenUse?(today: number, week: number): Promise<TokenSummary>;
  /** Asks one provider's account for its limits now. */
  refreshProviderUsage?(provider: string): Promise<ProviderUsage>;
  syncProviders?(provider: string | null, action: VersionAction): Promise<CapabilityMatrix | null>;
  onVersionsChanged?(callback: () => void): () => void;
  probeMatrix(): Promise<CapabilityMatrix | null>;
  themeOverride(): Promise<unknown>;
  mainAgents(project?: string): Promise<MainAgentChoice[]>;
  prepareCheckout?(project: string | null): Promise<void>;
  /** Spec 62: whether the window is glass and whether the UI draws its buttons. */
  windowShell(): Promise<WindowShell>;
  /** Spec 61: the sidebar's rows, in order, with each thread's status. */
  listThreads(changed?: string[]): Promise<ThreadRow[]>;
  renameThread(id: string, title: string): Promise<void>;
  markThread(id: string, done: boolean, activity: string): Promise<void>;
  pinThread(id: string, pinned: boolean): Promise<void>;
  archiveThread(id: string): Promise<void>;
  restoreThread?(id: string): Promise<void>;
  /** Threads whose messages contain the words. */
  searchThreads?(words: string): Promise<ThreadHit[]>;
  deleteThread?(id: string): Promise<void>;
  /** Sorts what the user says into notes, actions and a reply. Sends nothing to an agent. */
  thinkAloud?(text: string, context: ThinkContext): Promise<ThinkReply>;
  forgetThoughts?(): Promise<void>;
  /** Live speech to text, where Referat's engine is installed. */
  speech?: SpeechApi;
  storage?(): Promise<StorageUse>;
  /** Removes everything in the Harness home that can be made again. */
  freeSpace?(): Promise<void>;
  /** Removes one working copy, also with changes only it has. */
  removeCopy?(path: string): Promise<void>;
  /** What would be lost with a working copy. */
  copyChanges?(path: string): Promise<CopyChanges>;
  /** Scheduled threads and watched pull requests. */
  automations?(): Promise<Automations>;
  listProjects?(): Promise<ProjectList>;
  createProject?(draft: ProjectDraft): Promise<Project>;
  /** The user is in the project's chat. Answers with a summary when they were away for long. */
  visitProject?(id: string): Promise<ProjectAway | null>;
  getSquad?(id: string): Promise<import("./contracts/SquadState").SquadState>;
  suggestSquad?(id: string, message: string): Promise<import("./contracts/SquadSelection").SquadSelection>;
  editSquad?(id: string, assignment: string | null, selection: import("./contracts/SquadSelection").SquadSelection, confirmRemoval: boolean): Promise<import("./contracts/SquadState").SquadState>;
  projectAnswers?(id: string, sources: string[]): Promise<ProjectAnswer[]>;
  /** Into a project, or out of its project without one. */
  moveThread?(id: string, project: string | null): Promise<void>;
  projectFiles?(id: string): Promise<ProjectFile[]>;
  /** The open pull requests in each of the project's repositories. */
  projectPulls?(id: string): Promise<RepositoryPulls[]>;
  /** The open pull requests in the folders of these threads, by thread. A folder that is not on GitHub is left out. */
  folderPulls?(ids: string[]): Promise<Record<string, RepositoryPulls>>;
  /** `files` are saved with `saveAttachment` first. */
  addProjectFiles?(id: string, files: MediaFile[]): Promise<void>;
  /** Takes a file off the list. Only one in the project's own folder is deleted. */
  removeProjectFile?(id: string, path: string): Promise<void>;
  /** What the chat's agent is told before the user's words. */
  projectPrompt?(id: string): Promise<string>;
  editProject?(id: string, name: string, about: string): Promise<void>;
  /** A folder on this computer, or `owner/name` on GitHub, which is cloned when it is not here. */
  addProjectRepository?(id: string, from: { path?: string; github?: string }): Promise<void>;
  removeProjectRepository?(id: string, path: string): Promise<void>;
  /** Without `before` a new line, without `text` that line goes. */
  editProjectMemory?(id: string, before: string | null, text: string | null): Promise<void>;
  onProjectsChanged?(callback: () => void): () => void;
  saveSchedule?(draft: ScheduleDraft): Promise<void>;
  enableSchedule?(id: string, enabled: boolean): Promise<void>;
  deleteSchedule?(id: string): Promise<void>;
  /** Starts a run now, besides the planned ones. */
  runSchedule?(id: string): Promise<void>;
  /** Failed checks and new comments on the pull request wake the thread `id`. */
  watchPull?(id: string, number: number): Promise<void>;
  unwatchPull?(repository: string, number: number): Promise<void>;
  onAutomationsChanged?(callback: () => void): () => void;
  appHealth?(): Promise<AppHealth>;
  openLogs?(): Promise<void>;
  reportUiError?(message: string): Promise<void>;
  /** Whether the project names MCP servers the user has not approved. */
  projectServersWait?(id: string): Promise<boolean>;
  /** Lets the project's agents start exactly these MCP servers. */
  approveProjectServers?(id: string, servers: ExtraMcpServer[]): Promise<void>;
  /** Stops a thread's turn, its workers and its agent. */
  stopThread(id: string): Promise<void>;
  pauseThread?(id: string): Promise<void>;
  resumeThread?(id: string, guidance: string, releaseReserve?: number, excluded?: import("@/contracts/TaskLink").TaskLink[]): Promise<void>;
  undoBuilder?(id: string, worker: string): Promise<void>;
  openWebLink?(url: string): Promise<void>;
  openThreadFolder(id: string): Promise<void>;
  gitReviewView?(id: string, token: string): Promise<ThreadView>;
  closeGitReview?(token: string): Promise<void>;
  restoreNewFiles?(): Promise<void>;
  /** Old items may be missing at first: see `EARLIER` in threadUpdates.ts. */
  threadView(id: string): Promise<ThreadView>;
  /** Makes the next `threadView` bring the items from this row on. False when one on its way does. */
  wantHistory?(id: string, from: number, worker?: string): boolean;
  checkpoints?(id: string, action: CheckpointAction): Promise<CheckpointView>;
  conflicts?(): Promise<PathConflict[]>;
  projectMap?(id: string, choice: MapChoice | null): Promise<MapStatus>;
  projectMemory?(id: string, change: MemoryChange | null): Promise<ProjectMemory>;
  gitProject?(id: string): Promise<ProjectGit>;
  gitSearchIssues?(id: string, query: string): Promise<IssueHit[]>;
  gitIssue?(id: string, number: number): Promise<ProjectIssue>;
  gitCompare?(id: string, pull: ReviewedPull, previous: string): Promise<string>;
  gitDiff?(id: string, pull: ReviewedPull): Promise<string>;
  gitMerge?(id: string, pull: ReviewedPull): Promise<void>;
  projectContext?(id: string): Promise<ProjectContext>;
  overrideRoute?(id: string, role: Role, provider: string | null): Promise<void>;
  reviewArtifact?(id: string, run: string, path: string): Promise<ArtifactPreview>;
  threadReview?(id: string): Promise<ThreadReview>;
  /** The files a thread has changed. A review passes the base it started from. */
  threadChanges?(id: string, base: string | null): Promise<ChangeList>;
  /** The files in a thread's folder, to open and edit beside it. A save over contents not seen returns them instead. */
  files?: import("./files/buffer").FilesApi;
  /** One file's changes, or only what is new since the contents `seen`. */
  filePatch?(id: string, base: string, path: string, seen: string | null): Promise<FilePatch>;
  /** Remembers what the user has read, so the next round can show only what is new. */
  keepSeen?(id: string, base: string, path: string, stamp: string): Promise<void>;
  /** The trust level the new-thread page preselects. */
  defaultTrust(): Promise<Trust>;
  chooseProject?(): Promise<FolderEntry | null>;
  /** The folder picker: the folders in `path`, or the places to start from. */
  listFolders(path: string | null): Promise<FolderListing>;
  /** Why a thread's project folder cannot be used, or null when it can. */
  folderTrouble?(path: string): Promise<string | null>;
  startThread(provider: string, project: string | null, message: string, choice: ThreadChoice, attachments?: MediaFile[], at?: number): Promise<string>;
  /** Keeps the message in its idle thread until `at`, in Unix seconds. */
  sendLater?(id: string, message: string, attachments: MediaFile[], at: number): Promise<void>;
  /** Spec 68: `attachments` are files `saveAttachment` saved. */
  /** Spec 73: `other` does what Send does not while a turn runs (Ctrl+Enter). */
  sendMessage(id: string, message: string, attachments: MediaFile[], other?: boolean, reply?: import('./contracts/ProjectReply').ProjectReply, squad?: import("./contracts/SquadSelection").SquadSelection): Promise<void>;
  /** Spec 68: saves a pasted, dropped or picked file under `~/.harness/media`. */
  saveAttachment(file: File): Promise<MediaFile>;
  /** The URL the webview loads a file the thread shows from. */
  renderSrc(id: string): string;
  mediaSrc(path: string): string;
  previewHtml(thread: string, path: string): Promise<string>;
  /** Opens a file the thread shows in the system's own app. */
  openMedia(path: string): Promise<void>;
  /** Shows a file the thread shows in its folder. */
  revealMedia(path: string): Promise<void>;
  /** Spec 58: the model, thought level and trust level from the next turn on. */
  changeChoice(id: string, choice: ThreadChoice): Promise<void>;
  /** Stops the running turn; messages that waited for it come back to go in the composer. */
  stopTurn(id: string): Promise<WaitingMessage[]>;
  /** Spec 69: stops the running turn so the waiting messages go at once. */
  steerTurn(id: string): Promise<void>;
  dismissDelivery?(id: string, items: WaitingMessage[], again?: boolean): Promise<void>;
  /** Spec 69: returns the waiting message with its attachments, or null if already sent. */
  unqueueMessage(id: string, index: number, revision: number): Promise<WaitingMessage | null>;
  /** Spec 69: closes a question without answering it. */
  dismissCard(thread: string, card: string): Promise<void>;
  /** Spec 70: a new thread with the same project, agent, picks and first message; its id. */
  rerunThread(id: string): Promise<string>;
  /** Spec 70: the thread goes on with another main agent. */
  switchMainAgent(id: string, provider: string, model?: string | null): Promise<void>;
  /** Spec 70: the version of a downloaded update waiting for a restart. */
  checkForUpdates(): Promise<string | null>;
  updateReady(): Promise<string | null>;
  /** What the waiting update changes, as Markdown. */
  updateNotes?(): Promise<string | null>;
  restartToUpdate(): Promise<void>;
  /** Stops one worker of the open thread. */
  stopWorker(id: string, worker: string): Promise<void>;
  /** Spec 71: the user's words for one worker. */
  messageWorker(id: string, worker: string, text: string): Promise<void>;
  /** Spec 71: runs a worker's task again, on another model or the role's. */
  restartWorker(id: string, worker: string, model: string | null): Promise<void>;
  /** Spec 71: the main agent goes on in a fresh session. */
  compactThread(id: string): Promise<void>;
  /** Spec 51: undoes a settings change made in the thread. */
  undoSetting(id: string, change: number): Promise<void>;
  /** An answer that nothing waits for any more goes to the agent as the user's next message. */
  answerCard(thread: string, card: string, answer: string): Promise<void>;
  /** Spec 53: the global settings, the log and the files. */
  settingsPage(): Promise<SettingsPage>;
  /** What each setting can hold. */
  settingFields(): Promise<SettingField[]>;
  /** The user's preferences.md, which the main agent reads. */
  preferences(): Promise<string>;
  savePreferences(text: string): Promise<void>;
  /** The user's own change; `value` is JSON, or text for a string. */
  changeSetting(key: string, value: string, reason: string): Promise<void>;
  undoSettingChange(change: number): Promise<void>;
  skills(project: string | null, provider: string): Promise<SkillInfo[]>;
  readSkill(project: string | null, provider: string, id: string, version: number | null): Promise<string>;
  changeSkill(change: SkillChange): Promise<void>;
  /** Spec 56: one sample of Harness and the running agents. */
  resources(): Promise<Resources>;
  /** Spec 57: stops a main agent (no worker) or a worker of the open thread. */
  stopProcess(thread: string, worker: string | null): Promise<void>;
  /** Spec 65: probes one provider (all with null) and saves the result as the latest probe. */
  runProbe(provider: string | null): Promise<CapabilityMatrix>;
  /** Calls back with each line of a running probe's progress. Returns the unsubscribe. */
  onProbeProgress(callback: (line: string) => void): () => void;
  /** Calls back with a thread's id whenever its ledger grows. Returns the unsubscribe. */
  onThreadChanged(callback: (id: string) => void): () => void;
  /** Spec 69: calls back with the words a turn is writing, between two ledger changes. */
  onThreadLive(callback: (live: ThreadLive) => void, id: string): () => void;
  /** Spec 70: an update finished downloading. */
  onUpdateReady(callback: (version: string) => void): () => void;
  /** Spec 70: a notification asks to open a thread. */
  onOpenThread(callback: (id: string) => void): () => void;
  /** Backups go through the computer's own file dialogs. */
  backup?: BackupApi;
  /** Phone access. Only the computer decides who may connect. */
  phone?: PhoneAccess;
  /** On a phone: its own notifications. */
  push?: PushAccess;
  /** On a phone: the connection was away, so changes may have been missed. */
  onReconnect?(callback: () => void): () => void;
}

export interface PhoneAccess {
  status(): Promise<RemoteStatus>;
  enable(enabled: boolean): Promise<RemoteStatus>;
  pair(): Promise<PairingCode>;
  forget(id: string): Promise<RemoteStatus>;
  onChanged(callback: () => void): () => void;
}

type Reader = ReturnType<typeof threadReader>;

export const createApi = (
  { call, upload, put, listenTo, source }: Host,
  readThread: Reader = threadReader((id, previous, history) => call("thread_view", { id, previous, history })),
): Api => ({
  appVersion: () => call<string>("app_version"),
  openViewer: (request) => call<void>("open_viewer", { request }),
  viewerAnnotation: (file, note) => call<void>("viewer_annotation", { file, note }),
  onViewerAnnotation: (callback) => listenTo<ViewerAnnotation>("viewer-annotation", callback),
  geminiAccount: (signIn) => call<string>("gemini_account", { signIn }),
  providerVersions: () => call<ProviderVersion[]>("provider_versions"),
  providerUsage: () => call<ProviderUsage[]>("provider_usage"),
  tokenUse: (today, week) => call<TokenSummary>("token_use", { today, week }),
  refreshProviderUsage: (provider) => call<ProviderUsage>("refresh_provider_usage", { provider }),
  syncProviders: (provider, action) => call<CapabilityMatrix | null>("sync_providers", { provider, action }),
  onVersionsChanged: (callback) => listenTo("provider-versions-changed", callback),
  probeMatrix: () => call<CapabilityMatrix | null>("probe_matrix"),
  themeOverride: () => call<unknown>("theme_override"),
  mainAgents: (project) => call<MainAgentChoice[]>("main_agents", { project: project ?? null }),
  prepareCheckout: project => call<void>("prepare_checkout", { project }),
  windowShell: () => call<WindowShell>("window_shell"),
  listThreads: listReader((changed, base) => call("list_threads", { changed, base })),
  renameThread: (id, title) => call<void>("rename_thread", { id, title }),
  markThread: (id, done, activity) => call<void>("mark_thread", { id, done, activity }),
  pinThread: (id, pinned) => call<void>("pin_thread", { id, pinned }),
  archiveThread: (id) => call<void>("archive_thread", { id }),
  searchThreads: (words) => call<ThreadHit[]>("search_threads", { words }),
  restoreThread: (id) => call<void>("restore_thread", { id }),
  deleteThread: (id) => call<void>("delete_thread", { id }),
  thinkAloud: (text, context) => call<ThinkReply>("think_aloud", { text, context }),
  forgetThoughts: () => call<void>("forget_thoughts"),
  automations: () => call<Automations>("automations"),
  listProjects: () => call<ProjectList>("list_projects"),
  createProject: (draft) => call<Project>("create_project", { draft }),
  visitProject: (id) => call<ProjectAway | null>("visit_project", { id }),
  getSquad: id => call("get_squad", { id }),
  suggestSquad: (id, message) => call("suggest_squad", { id, message }),
  editSquad: (id, assignment, selection, confirmRemoval) => call("edit_squad", { id, assignment, selection, confirmRemoval }),
  projectAnswers: (id, sources) => call<ProjectAnswer[]>("project_answers", { id, sources }),
  moveThread: (id, project) => call<void>("move_thread", { id, project }),
  projectFiles: (id) => call<ProjectFile[]>("project_files", { id }),
  folderPulls: (ids) => call<Record<string, RepositoryPulls>>("folder_pulls", { ids }),
  projectPulls: (id) => call<RepositoryPulls[]>("project_pulls", { id }),
  addProjectFiles: (id, files) => call<void>("add_project_files", { id, files }),
  removeProjectFile: (id, path) => call<void>("remove_project_file", { id, path }),
  projectPrompt: (id) => call<string>("project_prompt", { id }),
  editProject: (id, name, about) => call<void>("edit_project", { id, name, about }),
  addProjectRepository: (id, { path, github }) => call<void>("add_project_repository", { id, path, github }),
  removeProjectRepository: (id, path) => call<void>("remove_project_repository", { id, path }),
  editProjectMemory: (id, before, text) => call<void>("edit_project_memory", { id, before, text }),
  onProjectsChanged: (callback) => listenTo("projects-changed", callback),
  saveSchedule: (draft) => call<void>("save_schedule", { draft }),
  enableSchedule: (id, enabled) => call<void>("enable_schedule", { id, enabled }),
  deleteSchedule: (id) => call<void>("delete_schedule", { id }),
  runSchedule: (id) => call<void>("run_schedule", { id }),
  watchPull: (id, number) => call<void>("watch_pull", { id, number }),
  unwatchPull: (repository, number) => call<void>("unwatch_pull", { repository, number }),
  onAutomationsChanged: (callback) => listenTo("automations-changed", callback),
  storage: () => call<StorageUse>("storage"),
  freeSpace: () => call<void>("free_space"),
  removeCopy: (path) => call<void>("remove_copy", { path }),
  copyChanges: (path) => call<CopyChanges>("copy_changes", { path }),
  appHealth: () => call<AppHealth>("app_health"),
  openLogs: () => call<void>("open_logs"),
  reportUiError: (message) => call<void>("report_ui_error", { message }),
  projectServersWait: (id) => call<boolean>("project_servers_wait", { id }),
  approveProjectServers: (id, servers) => call<void>("approve_project_servers", { id, servers }),
  stopThread: (id) => call<void>("stop_thread", { id }),
  pauseThread: (id) => call<void>("pause_thread", { id }),
  resumeThread: (id, guidance, releaseReserve, excluded) => call<void>("resume_thread", { id, guidance, releaseReserve, excluded }),
  undoBuilder: (id, worker) => call<void>("undo_builder", { id, worker }),
  openWebLink: (url) => call<void>("open_web_link", { url }),
  openThreadFolder: (id) => call<void>("open_thread_folder", { id }),
  gitReviewView: (id, token) => call<ThreadView>("git_review_view", { id, token }),
  closeGitReview: token => call<void>("close_git_review", { token }),
  restoreNewFiles: async () => {
    const files = recoverNew()?.files ?? [];
    if (files.length) await call<void>("restore_attachments", { files });
  },
  threadView: async id => {
    const files = loadFiles(id, () => "").map(entry => entry.file);
    if (files.length) await call<void>("restore_attachments", { files });
    return readThread(id, savedOpening(id));
  },
  wantHistory: readThread.want,
  checkpoints: (id, action) => call<CheckpointView>("checkpoints", { id, action }),
  conflicts: () => call<PathConflict[]>("conflicts"),
  projectMap: (id, choice) => call<MapStatus>("project_map", { id, choice }),
  projectMemory: (id, change) => call<ProjectMemory>("project_memory", { id, change }),
  gitProject: id => call<ProjectGit>("git_project", { id }),
  gitSearchIssues: (id, query) => call<IssueHit[]>("git_search_issues", { id, query }),
  gitIssue: (id, number) => call<ProjectIssue>("git_issue", { id, number }),
  gitCompare: (id, pull, previous) => call<string>("git_compare", { id, pull, previous }),
  gitDiff: (id, pull) => call<string>("git_diff", { id, pull }),
  gitMerge: (id, pull) => call<void>("git_merge", { id, pull }),
  projectContext: (id) => call<ProjectContext>("project_context", { id }),
  overrideRoute: (id, role, provider) => call<void>("override_route", { id, role, provider }),
  reviewArtifact: (id, run, path) => call<ArtifactPreview>("review_artifact", { id, run, path }),
  threadReview: (id) => call<ThreadReview>("thread_review", { id }),
  threadChanges: (id, base) => call<ChangeList>("thread_changes", { id, base }),
  files: {
    list: (id) => call("thread_files", { id }),
    read: (id, path) => call("read_thread_file", { id, path }),
    picture: (id, path) => call("thread_picture", { id, path }), put, play: async (id, path) => source(await call<string>("thread_media", { id, path }), "media"), pdf: inTauri() ? (id, path) => call("save_slides_pdf", { id, path }) : undefined,
    presentation: (id, path) => call("thread_presentation", { id, path }), createSlides: (id, path, text) => call("create_thread_slides", { id, path, text }), save: (id, path, text, stamp) => call("save_thread_file", { id, path, text, stamp }), ...styleCalls(call),
  },
  filePatch: (id, base, path, seen) => call<FilePatch>("file_patch", { id, base, path, seen }),
  keepSeen: (id, base, path, stamp) => call<void>("keep_seen", { id, base, path, stamp }),
  defaultTrust: () => call<Trust>("default_trust"),
  chooseProject: typeof navigator !== "undefined" && navigator.platform.startsWith("Win")
    ? () => call<FolderEntry | null>("choose_project")
    : undefined,
  listFolders: (path) => call<FolderListing>("list_folders", { path }),
  folderTrouble: (path) => call<string | null>("folder_trouble", { path }),
  startThread: (provider, project, message, choice, attachments = [], at) =>
    call<string>("start_thread", { provider, project, message, choice, attachments, at: at ?? null }),
  sendLater: (id, message, attachments, at) => call<void>("send_later", { id, message, attachments, at }),
  sendMessage: (id, message, attachments, other, reply, squad) => call<void>("send_message", { id, message, attachments, other: other ?? false, ...(reply ? { reply } : squad && { squad }) }),
  saveAttachment: upload,
  renderSrc: (id) => source(id, "render"),
  mediaSrc: (path) => source(path, "media"),
  previewHtml: (thread, path) => call<string>("preview_html", { thread, path }),
  openMedia: (path) => call<void>("open_media", { path }),
  revealMedia: (path) => call<void>("reveal_media", { path }),
  changeChoice: (id, choice) => call<void>("change_choice", { id, choice }),
  stopTurn: (id) => call<WaitingMessage[]>("stop_turn", { id }),
  steerTurn: (id) => call<void>("steer_turn", { id }),
  dismissDelivery: (id, items, again) => call<void>("dismiss_delivery", { id, items, again }),
  unqueueMessage: (id, index, revision) => call<WaitingMessage | null>("unqueue_message", { id, index, revision }),
  dismissCard: (thread, card) => call<void>("dismiss_card", { id: thread, card }),
  rerunThread: (id) => call<string>("rerun_thread", { id }),
  switchMainAgent: (id, provider, model) => call<void>("switch_main_agent", { id, provider, model: model ?? null }),
  checkForUpdates: () => call<string | null>("check_for_updates"),
  updateReady: () => call<string | null>("update_ready"),
  updateNotes: () => call<string | null>("update_notes"),
  restartToUpdate: () => call<void>("restart_to_update"),
  stopWorker: (id, worker) => call<void>("stop_worker", { id, worker }),
  messageWorker: (id, worker, text) => call<void>("message_worker", { id, worker, text }),
  restartWorker: (id, worker, model) => call<void>("restart_worker", { id, worker, model }),
  compactThread: (id) => call<void>("compact_thread", { id }),
  undoSetting: (id, change) => call<void>("undo_setting", { id, change }),
  answerCard: (thread, card, answer) => call<void>("answer_card", { id: thread, card, answer }),
  settingsPage: () => call<SettingsPage>("settings_page"),
  settingFields: () => call<SettingField[]>("setting_fields"),
  preferences: () => call<string>("preferences"),
  savePreferences: (text) => call<void>("save_preferences", { text }),
  changeSetting: (key, value, reason) => call<void>("change_setting", { key, value, reason }),
  undoSettingChange: (change) => call<void>("undo_setting_change", { change }),
  skills: (project, provider) => call<SkillInfo[]>("skills", {project,provider}),
  readSkill: (project, provider, id, version) => call<string>("read_skill", {project, provider, id, version}),
  changeSkill: (change) => call<void>("change_skill", {change}),
  resources: () => call<Resources>("resources"),
  stopProcess: (thread, worker) => call<void>("stop_process", { thread, worker }),
  runProbe: (provider) => call<CapabilityMatrix>("run_probe", { provider }),
  onThreadChanged: (callback) => listenTo("thread-changed", callback),
  onThreadLive(callback, id) {
    // The first chunk may precede listener registration and be the last one
    // before a long tool call. Read only the live slot after the listener exists.
    let stopped = false;
    let streamed = false;
    const stop = listenTo<ThreadLive>("thread-live", message => {
      if (stopped || message.id !== id) return;
      streamed = true;
      callback(message);
    }, () => {
      if (streamed) return;
      void call<ThreadLive["live"] | null>("thread_live", { id }).then(live => {
        if (live && !stopped && !streamed) callback({ id, live });
      }, () => { /* The active listener and the next ledger snapshot still work. */ });
    });
    return () => { stopped = true; stop(); };
  },
  onUpdateReady: (callback) => listenTo("update-ready", callback),
  onOpenThread: (callback) => listenTo("open-thread", callback),
  onProbeProgress: (callback) => listenTo("probe-progress", callback),
  backup: backupApi(call),
  phone: {
    status: () => call<RemoteStatus>("remote_status"),
    enable: (enabled) => call<RemoteStatus>("remote_enable", { enabled }),
    pair: () => call<PairingCode>("remote_pair"),
    forget: (id) => call<RemoteStatus>("remote_forget", { id }),
    onChanged: (callback) => listenTo("remote-changed", callback),
  },
});

export const tauriApi: Api = {
  ...createApi(tauriHost),
  // The sound goes through the app window, so a phone has no microphone here.
  speech: {
    available: () => tauriHost.call<boolean>("speech_available"),
    start: (language, words, listener) => {
      const onEvent = new Channel<SpeechEvent>();
      onEvent.onmessage = listener;
      return tauriHost.call<void>("listen_start", { language, words, onEvent });
    },
    audio: pcm => invoke<void>("listen_audio", new Uint8Array(pcm)),
    stop: () => tauriHost.call<void>("listen_stop"),
    onHidden: listener => tauriHost.listenTo("window-hidden", listener),
  },
};
