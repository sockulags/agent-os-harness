import type { CommandCategory } from "../contracts/CommandCategory";

/** The name of each kind of command in Settings → Permissions, and its scope where the name does not say it. */
export const categories = {
  githubIssues: ["Change GitHub issues", "Create, edit and close them."],
  pullRequests: ["Change pull requests", "Open, edit and comment on them."],
  workflows: ["Run GitHub Actions", "Start, stop and run workflows again."],
  gitPush: ["Push", "Uploads commits to a branch."],
  forcePush: ["Force push", "Replaces commits in the remote repository."],
  merge: ["Merge", "Branches and pull requests."],
  publish: ["Publish", "Packages and GitHub releases."],
  deploy: ["Deploy", "Also changes to infrastructure and clusters."],
  delete: ["Delete", "Whole folders, and issues and releases on GitHub."],
  database: ["Database changes", "Deletes rows, tables or databases."],
  network: ["Send data", "Sends data with commands such as curl and gh api."],
  messages: ["Send email", ""],
} satisfies Record<CommandCategory, [string, string]>;

/** What the user should know before allowing one: what it does, and whether it can be taken back. */
export const effects = {
  gitPush: { does: "Sends commits to the remote repository, where others can see them.", final: false, back: "A new commit can reverse the change, but the commits stay in the history." },
  forcePush: { does: "Replaces the branch in the remote repository. Commits that are only there disappear.", final: true, allow: "Allow force push once", back: "Hard to undo. Others who use the branch are affected." },
  merge: { does: "Merges one branch into another.", final: false, back: "A merge can be reversed with a new commit." },
  githubIssues: { does: "Changes or writes in an issue on GitHub, in your name.", final: false, back: "It can be changed back, but others may already have been notified." },
  pullRequests: { does: "Changes or writes in a pull request on GitHub, in your name.", final: false, back: "It can be changed back, but others may already have been notified." },
  workflows: { does: "Starts a workflow on GitHub. What it does depends on the workflow.", final: false, back: "The run can be cancelled, but not what it has already done." },
  publish: { does: "Publishes a version that others can download.", final: true, allow: "Allow publishing once", back: "A published version can seldom be taken back." },
  deploy: { does: "Changes what is running on a server or in the cloud.", final: false, back: "Whether it can be rolled back depends on the service." },
  delete: { does: "Deletes files and folders, or things on GitHub, for good. Nothing goes to the recycle bin.", final: true, allow: "Allow deletion once", back: "Cannot be undone, except for files that Git has saved." },
  database: { does: "Deletes rows, tables or whole databases.", final: true, allow: "Allow database change once", back: "Cannot be undone without a backup." },
  network: { does: "Sends data to an address on the internet.", final: true, allow: "Allow sending data once", back: "What has been sent cannot be taken back." },
  messages: { does: "Sends an email.", final: true, allow: "Allow sending email once", back: "A sent email cannot be taken back." },
} satisfies Record<CommandCategory, { does: string; back: string } & ({ final: false } | { final: true; allow: string })>;
