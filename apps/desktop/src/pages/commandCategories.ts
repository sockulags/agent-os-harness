import type { CommandCategory } from "../contracts/CommandCategory";

/** The name and scope of each kind of command, in Settings → Permissions. */
export const categories = {
  githubIssues: ["GitHub issues", "Create, comment, change labels, edit, close or reopen."],
  pullRequests: ["Pull requests", "Create, edit, comment, review, close or reopen."],
  workflows: ["GitHub Actions", "Start a workflow with gh workflow run."],
  gitPush: ["Push", "Push commits without forcing a remote update."],
  forcePush: ["Force push", "Rewrite remote history, including force-with-lease and mirror pushes."],
  merge: ["Merge", "Merge branches with Git or pull requests with gh pr merge."],
  publish: ["Publish", "Publish packages or create, edit and upload GitHub releases."],
  deploy: ["Deploy", "Run deployment scripts or change infrastructure and clusters."],
  delete: ["Destructive deletes", "Remove directory trees or delete GitHub issues and releases."],
  database: ["Database changes", "Drop or truncate tables, databases and schemas, or delete rows."],
  network: ["API writes", "Send data with gh api, curl, wget or PowerShell web commands."],
  messages: ["Email", "Send email with command-line mail tools or PowerShell."],
} satisfies Record<CommandCategory, [string, string]>;

/** What the user should know before allowing one: what it does, and whether it can be taken back. */
export const effects = {
  gitPush: { does: "Sends commits to the remote repository, where others can see them.", final: false, back: "A new commit can reverse the change, but the commits stay in the history." },
  forcePush: { does: "Replaces the branch in the remote repository. Commits that are only there disappear.", final: true, back: "Hard to undo. Others who use the branch are affected." },
  merge: { does: "Merges one branch into another.", final: false, back: "A merge can be reversed with a new commit." },
  githubIssues: { does: "Changes or writes in an issue on GitHub, in your name.", final: false, back: "It can be changed back, but others may already have been notified." },
  pullRequests: { does: "Changes or writes in a pull request on GitHub, in your name.", final: false, back: "It can be changed back, but others may already have been notified." },
  workflows: { does: "Starts a workflow on GitHub. What it does depends on the workflow.", final: false, back: "The run can be cancelled, but not what it has already done." },
  publish: { does: "Publishes a version that others can download.", final: true, back: "A published version can seldom be taken back." },
  deploy: { does: "Changes what is running on a server or in the cloud.", final: false, back: "Whether it can be rolled back depends on the service." },
  delete: { does: "Deletes files and folders, or things on GitHub, for good. Nothing goes to the recycle bin.", final: true, back: "Cannot be undone, except for files that Git has saved." },
  database: { does: "Deletes rows, tables or whole databases.", final: true, back: "Cannot be undone without a backup." },
  network: { does: "Sends data to an address on the internet.", final: true, back: "What has been sent cannot be taken back." },
  messages: { does: "Sends an email.", final: true, back: "A sent email cannot be taken back." },
} satisfies Record<CommandCategory, { does: string; final: boolean; back: string }>;
