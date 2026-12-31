import type { SettingField } from "../contracts/SettingField";
import type { SettingsPage } from "../contracts/SettingsPage";

/** A recorded settings page: invented values, no real paths from anyone's machine. */
export const SAMPLE_SETTINGS: SettingsPage = {
  globalFile: "C:/Users/you/.harness/settings.json",
  logFile: "C:/Users/you/.harness/settings-log.jsonl",
  commandPermissions: (["githubIssues", "pullRequests", "workflows", "gitPush", "forcePush", "merge", "publish", "deploy", "delete", "database", "network", "messages"] as const)
    .map(category => ({ category, selected: null, inherited: category === "gitPush" ? "allow" : "ask", locked: false })),
  values: [
    { key: "agentOs.path", value: '"C:/code/agent-os/experimental/agent-os-beta"', inFile: true, locked: false },
    { key: "checks.commands.test", value: '"pnpm test"', inFile: true, locked: false },
    { key: "dictation.enabled", value: String(new URLSearchParams(window.location.search).has("dictate")), inFile: false, locked: false },
    { key: "dictation.language", value: '"sv"', inFile: false, locked: false },
    { key: "dictation.swedish", value: '"tinyAsr"', inFile: false, locked: false },
    { key: "gate.confirmPatterns", value: '["npm\\\\s+publish\\\\b","terraform\\\\s+apply\\\\b"]', inFile: false, locked: false },
    { key: "gate.planFirst", value: "true", inFile: false, locked: false },
    { key: "mcpServers", value: "[]", inFile: false, locked: false },
    { key: "mcp.port", value: "0", inFile: false, locked: true },
    { key: "roles.allowedProviders", value: '["claude","codex"]', inFile: true, locked: false },
    { key: "roles.builder.provider", value: '"codex"', inFile: true, locked: false },
    { key: "roles.builder.model", value: "null", inFile: false, locked: false },
    { key: "roles.reviewer.provider", value: "null", inFile: false, locked: false },
    { key: "settings.lockedKeys", value: '["updates","mcp"]', inFile: false, locked: true },
    { key: "threads.defaultTrust", value: '"standard"', inFile: false, locked: false },
    { key: "threads.freshAtPercent", value: "85", inFile: false, locked: false },
    { key: "threads.notify", value: "true", inFile: false, locked: false },
    { key: "window.material", value: '"mica"', inFile: false, locked: false },
    { key: "workers.keepWorktrees", value: "false", inFile: false, locked: false },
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

const named = (...values: string[]) => values.map((value) => ({ value, name: null }));
const providers = named("claude", "codex", "gemini");
const count = (min: number, max: number | null = 4_294_967_295) => ({ kind: "number", min, max }) as const;

/** What the core says each sample setting can hold. */
export const SAMPLE_FIELDS: SettingField[] = [
  { key: "checks.commands.test", control: { kind: "text", optional: true } },
  { key: "dictation.enabled", control: { kind: "switch" } },
  { key: "dictation.language", control: { kind: "choice", options: named("sv", "en"), optional: false } },
  { key: "dictation.swedish", control: { kind: "choice", options: [{ value: "tinyAsr", name: "TinyASR" }, { value: "kbWhisperSmall", name: "KB-Whisper small" }, { value: "referat", name: "KB-Whisper from Referat" }], optional: false } },
  { key: "gate.confirmPatterns", control: { kind: "lines" } },
  { key: "gate.planFirst", control: { kind: "switch" } },
  { key: "mcpServers", control: { kind: "json" } },
  { key: "roles.allowedProviders", control: { kind: "many", options: providers } },
  { key: "roles.builder.provider", control: { kind: "choice", options: providers, optional: true } },
  { key: "roles.builder.model", control: { kind: "choice", options: [{ value: "gpt-small", name: "GPT Small" }, { value: "gpt-large", name: "GPT Large" }], optional: true } },
  { key: "roles.reviewer.provider", control: { kind: "choice", options: providers, optional: true } },
  { key: "threads.defaultTrust", control: { kind: "choice", options: named("ask", "standard", "full"), optional: false } },
  { key: "threads.freshAtPercent", control: count(0, 100) },
  { key: "window.material", control: { kind: "choice", options: named("mica", "acrylic"), optional: false } },
  { key: "workers.keepWorktrees", control: { kind: "switch" } },
  { key: "workers.maxParallel", control: count(1) },
  { key: "workers.waitSeconds", control: count(0, null) },
];
