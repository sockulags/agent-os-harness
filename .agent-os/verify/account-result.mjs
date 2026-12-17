// Keep raw CLI replies, commands, local paths and prompt details in private evidence.
const names = ["start", "prompt", "usage", "write", "readOnly", "cancel", "resume", "gateRefusedWrite", "mcpTool", "steering"];
const outcomes = ["pass", "fail", "unsupported", "error", "notReached"];
const required = ["start", "prompt", "write", "gateRefusedWrite", "mcpTool"];

export function accountResult(id, cli, matrix) {
  const matches = matrix?.providers?.filter(p => p.provider === id) ?? [];
  const report = matches.length === 1 ? matches[0] : null;
  const checks = Object.fromEntries(names.map(name => {
    const rows = report?.checks?.filter(c => c.id === name) ?? [];
    const result = rows.length === 1 && outcomes.includes(rows[0].status) ? rows[0].status : "unknown";
    return [name, result];
  }));
  const acp = ["ready", "notInstalled", "notSignedIn", "error"].includes(report?.status) ? report.status : "unknown";
  const authenticated = cli === "signed in" || (id === "gemini" && cli === "ACP only");
  const work = authenticated && acp === "ready" && (id === "gemini" ? report?.gateMode === "default" : Boolean(report?.gateMode)) &&
    required.every(check => checks[check] === "pass");
  const explore = work && checks.readOnly === "pass" &&
    ["plan", "read-only"].includes(report?.readOnlyMode) && report.modes?.includes(report.readOnlyMode) === true;
  const passed = work && checks.cancel === "pass" && checks.resume === "pass";
  return { id, cli, acp, prompt: checks.prompt, checks, work, explore, passed };
}
