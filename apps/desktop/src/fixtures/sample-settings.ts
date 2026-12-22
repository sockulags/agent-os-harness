import type { AgentOsSource } from "../contracts/AgentOsSource";
import type { SettingsPage } from "../contracts/SettingsPage";

/** A recorded settings page: invented values, no real paths from anyone's machine. */
export const SAMPLE_SETTINGS: SettingsPage = {
  globalFile: "C:/Users/you/.harness/settings.json",
  logFile: "C:/Users/you/.harness/settings-log.jsonl",
  commandPermissions: (["githubIssues", "pullRequests", "workflows", "gitPush", "forcePush", "merge", "publish", "deploy", "delete", "database", "network", "messages"] as const)
    .map(category => ({ category, selected: null, inherited: category === "gitPush" ? "allow" : "ask", locked: false })),
  values: [
    { key: "agentOs.path", value: '"C:/code/agent-os/experimental/agent-os-beta"', inFile: true, locked: false },
    { key: "mcp.port", value: "0", inFile: false, locked: true },
    { key: "roles.builder.provider", value: '"codex"', inFile: true, locked: false },
    { key: "settings.lockedKeys", value: '["updates","mcp"]', inFile: false, locked: true },
    { key: "threads.notify", value: "true", inFile: false, locked: false },
    { key: "workers.maxParallel", value: "3", inFile: true, locked: false },
    { key: "workers.waitSeconds", value: "50", inFile: false, locked: false },
  ],
  log: [
    {
      change: {
        id: 3,
        at: "2026-12-08T11:02:00Z",
        thread: null,
        scope: "global",
        file: "C:/Users/you/.harness/settings.json",
        key: "workers.maxParallel",
        before: "2",
        after: "3",
        reason: "Three builders fit on this machine.",
        undoes: null,
      },
      canUndo: true,
      undoneBy: null,
    },
    {
      change: {
        id: 2,
        at: "2026-12-08T10:40:00Z",
        thread: null,
        scope: "global",
        file: "C:/Users/you/.harness/settings.json",
        key: "roles.builder.provider",
        before: '"claude"',
        after: '"codex"',
        reason: "undo of change 1",
        undoes: 1,
      },
      canUndo: false,
      undoneBy: null,
    },
    {
      change: {
        id: 1,
        at: "2026-12-08T10:12:00Z",
        thread: "t-20261208-0001",
        scope: "global",
        file: "C:/Users/you/.harness/settings.json",
        key: "roles.builder.provider",
        before: '"codex"',
        after: '"claude"',
        reason: "Codex timed out twice on this repository.",
        undoes: null,
      },
      canUndo: false,
      undoneBy: 2,
    },
  ],
};

/** A recorded agent-os source: a checkout of a branch, with the repository's refs. */
export const SAMPLE_SOURCE: AgentOsSource = {
  kind: "checkout",
  mainActive: false,
  officialRepo: false,
  folder: "C:/Users/you/.harness/agent-os/agent-os-3f9a1c20/8d1e5b7a90c4/experimental/agent-os-beta",
  repo: "https://github.com/example/agent-os",
  ref: "agent/beta-skeleton",
  commit: "8d1e5b7a90c4f2e6b1a3c5d7e9f0a2b4c6d8e0f1",
  refs: ["agent/beta-skeleton", "main", "v0.19.0", "v0.19.1"],
  problem: null,
};
