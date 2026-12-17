import { accountResult } from "./account-result.mjs";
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
  if (id === "gemini") {
    const status = spawnSync("agy.exe", ["login", "--status"], { ...options, timeout: 10000, stdio: "ignore" });
    return status.status === 0 ? "signed in" : "ACP only";
  }
  const args = id === "codex" ? ["login", "status"] : ["auth", "status", "--json"];
  const result = spawnSync(id + ".exe", args, { ...options, timeout: 30000 });
  if (result.error || result.status !== 0) return "unconfirmed";
  if (id === "codex") return /^\s*logged in/im.test(result.stdout + result.stderr) ? "signed in" : "unconfirmed";
  try { return JSON.parse(result.stdout).loggedIn === true ? "signed in" : "unconfirmed"; }
  catch { return "unconfirmed"; }
}

const summary = [];
for (const id of ids) {
  const cli = login(id);
  const out = join(dir, id + ".md");
  const probe = spawnSync(join(root, "target/debug/harness.exe"), ["probe", id, "--out", out], options);
  let matrix;
  if (probe.status === 0) {
    try { matrix = JSON.parse(await readFile(join(dir, id + ".json"), "utf8")); }
    catch { console.error(id, "unreadable probe output"); }
  } else console.error(id, "probe failed", probe.status);
  const result = accountResult(id, cli, matrix);
  console.log(result);
  summary.push(result);
  await writeFile(join(dir, "login.json"), JSON.stringify(summary, null, 2));
  if (!result.passed) process.exitCode = 1;
}
