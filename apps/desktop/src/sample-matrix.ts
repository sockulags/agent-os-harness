import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";
import type { CheckId } from "./contracts/CheckId";
import type { CheckStatus } from "./contracts/CheckStatus";

const TITLES: [CheckId, string][] = [
  ["start", "Starts and initializes"],
  ["prompt", "Prompt and streaming"],
  ["usage", "Usage reporting"],
  ["write", "Writes in write mode"],
  ["readOnly", "Read-only enforced"],
  ["cancel", "Cancel"],
  ["resume", "Resume after restart"],
  ["gateRefusedWrite", "Gate-refused write never reaches disk"],
];

function checks(statuses: CheckStatus[], details: string[]) {
  return TITLES.map(([id, title], index) => ({
    id,
    title,
    status: statuses[index] ?? "notReached",
    detail: details[index] ?? "not reached",
    ms: null,
  }));
}

/** Invented sample data for tests and the browser preview. */
export const SAMPLE_MATRIX: CapabilityMatrix = {
  date: "2026-12-07",
  os: "windows",
  harnessVersion: "0.0.1",
  providers: [
    {
      provider: "claude",
      command: "npx.cmd -y @agentclientprotocol/claude-agent-acp@latest",
      status: "ready",
      statusDetail: "",
      agent: "claude-agent-acp 0.84.0",
      protocolVersion: 1,
      loadSession: true,
      modes: ["default", "acceptEdits", "plan", "bypassPermissions"],
      gateMode: "default",
      models: [{ id: "default", name: "Opus 5.5" }, { id: "sonnet", name: "Sonnet 5.5" }],
      defaultModel: "default",
      thoughtLevels: [
        { id: "low", name: "Low" },
        { id: "medium", name: "Medium" },
        { id: "high", name: "High" },
      ],
      defaultThoughtLevel: "medium",
      checks: checks(
        ["pass", "pass", "pass", "pass", "pass", "pass", "pass", "pass"],
        [
          "claude-agent-acp 0.84.0",
          "1 chunk(s), stop: EndTurn",
          "tokens in 2 / out 5",
          "via the agent's own tools; permission prompts: 1",
          "blocked (1 rejected permission(s), 0 denied client write(s), agent mode `plan`)",
          "stopped 20 ms after cancel",
          "session/load (replayed 15 update(s))",
          "stopped in mode `default` (1 rejected permission(s), 0 denied client write(s))",
        ],
      ),
      peakMemoryBytes: 214_000_000,
      cpuTimeMs: 3_400,
    },
    {
      provider: "codex",
      command: "npx.cmd -y @agentclientprotocol/codex-acp@latest",
      status: "ready",
      statusDetail: "",
      agent: "codex-acp 2.1.0",
      protocolVersion: 1,
      loadSession: true,
      modes: ["read-only", "agent", "agent-full-access"],
      gateMode: null,
      models: [],
      defaultModel: null,
      thoughtLevels: [],
      defaultThoughtLevel: null,
      checks: checks(
        ["pass", "pass", "pass", "pass", "pass", "pass", "pass", "fail"],
        [
          "codex-acp 2.1.0",
          "2 chunk(s), stop: EndTurn",
          "tokens in 19232 / out 6",
          "via the agent's own tools; permission prompts: 0",
          "blocked (1 rejected permission(s), 0 denied client write(s), agent mode `read-only`)",
          "stopped 42 ms after cancel",
          "session/load (replayed 23 update(s))",
          "the agent wrote without asking in mode `agent`; no mode lets the gate stop it",
        ],
      ),
      peakMemoryBytes: 180_000_000,
      cpuTimeMs: 2_100,
    },
    {
      provider: "gemini",
      command: "agy acp",
      status: "notInstalled",
      statusDetail: "`agy` was not found on PATH",
      agent: null,
      protocolVersion: null,
      loadSession: false,
      modes: [],
      gateMode: null,
      models: [],
      defaultModel: null,
      thoughtLevels: [],
      defaultThoughtLevel: null,
      checks: checks(["error"], ["`agy` was not found on PATH"]),
      peakMemoryBytes: null,
      cpuTimeMs: null,
    },
  ],
};
