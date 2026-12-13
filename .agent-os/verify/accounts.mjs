import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ids = [...new Set(process.argv.slice(2))];
assert.ok(ids.length && ids.every(id => ["codex", "claude", "gemini"].includes(id)),
  "Name the live providers to check: codex, claude or gemini");
const output = join(root, "target/evidence");
await mkdir(output, { recursive: true });
const dir = await mkdtemp(join(output, "accounts-"));
console.log("Private evidence", dir);
const options = { cwd: dir, windowsHide: true, encoding: "utf8",
  env: { ...process.env, HARNESS_HOME: join(dir, "home") } };

function login(id) {
  if (id === "gemini") return "ACP only";
  const args = id === "codex" ? ["login", "status"] : ["auth", "status", "--json"];
  const result = spawnSync(id + ".exe", args, { ...options, timeout: 30000 });
  if (result.error || result.status !== 0) return "unconfirmed";
  if (id === "codex") return /logged in/i.test(result.stdout + result.stderr) ? "signed in" : "unconfirmed";
  return JSON.parse(result.stdout).loggedIn === true ? "signed in" : "unconfirmed";
}

const summary = [];
for (const id of ids) {
  const cli = login(id);
  const out = join(dir, id + ".md");
  const probe = spawnSync(join(root, "target/debug/harness.exe"), ["probe", id, "--out", out], options);
  assert.equal(probe.status, 0, probe.error?.message ?? "Probe failed for " + id);
  const { providers } = JSON.parse(await readFile(join(dir, id + ".json"), "utf8"));
  const report = providers.find(p => p.provider === id);
  const prompt = report.checks.find(c => c.id === "prompt").status;
  const passed = cli !== "unconfirmed" && report.status === "ready" && prompt === "pass";
  const result = { id, cli, acp: report.status, prompt, passed };
  console.log(result);
  summary.push(result);
  await writeFile(join(dir, "login.json"), JSON.stringify(summary, null, 2));
  if (!passed) process.exitCode = 1;
}
