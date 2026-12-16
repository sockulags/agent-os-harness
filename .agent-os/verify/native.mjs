import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, watch, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(join(process.env.APPDATA, "npm/node_modules/agent-video/package.json"));
const { chromium } = require("playwright");
const bin = name => join(root, "target/debug", name + ".exe");
const beta = process.env.AGENT_OS_BETA ?? join(process.env.USERPROFILE, ".codex/plugins/cache/agent-os-beta-local/agent-os-beta/0.0.1");
await readFile(join(beta, "skills/work/SKILL.md"));
const output = resolve(process.argv[2] ?? "target/evidence");
await mkdir(output, { recursive: true });
const dir = await mkdtemp(join(output, "native-"));
console.log("Evidence", dir);
const home = join(dir, "home");
await mkdir(home);
const env = { ...process.env, HARNESS_HOME: home };
const json = async file => JSON.parse(await readFile(file, "utf8"));
const definitions = ["claude", "codex", "gemini"].map(id => ({
  id, command: bin("harness-fake-agent"),
  env: { FAKE_ACP_STATE: join(dir, id), ...(id === "gemini" ? { FAKE_ACP_SIGNED_OUT: "1" } : {}) },
}));
for (const { id } of definitions) await mkdir(join(dir, id));
const file = join(home, "providers.json");
await writeFile(file, JSON.stringify(definitions));
await writeFile(join(home, "settings.json"), JSON.stringify({ agentOs: { path: beta }, updates: { endpoint: "" } }));
const probe = spawnSync(bin("harness"), ["probe", ...definitions.map(d => d.id),
  "--providers", file, "--out", join(dir, "probe.md")], {
  env, cwd: dir, windowsHide: true, timeout: 120000, encoding: "utf8",
});
assert.equal(probe.status, 0, probe.error?.message ?? probe.stderr);
const matrix = await json(join(home, "probe/latest.json"));
for (const { id } of definitions) {
  const report = matrix.providers.find(p => p.provider === id);
  console.log("Scripted", id, report?.status);
  assert.equal(report?.status, id === "gemini" ? "notSignedIn" : "ready");
}

async function endpoint(profile, signal) {
  for await (const event of watch(profile, { signal })) {
    if (!event.filename?.endsWith("DevToolsActivePort")) continue;
    const [port, path] = (await readFile(join(profile, event.filename), "utf8")).trim().split(/\r?\n/);
    if (/^\d+$/.test(port) && path?.startsWith("/devtools/browser/"))
      return "ws://127.0.0.1:" + port + path;
  }
}

async function launch(name, drive) {
  const profile = join(dir, name);
  const webview = join(profile, "EBWebView");
  await mkdir(webview, { recursive: true });
  const controller = new AbortController();
  const address = endpoint(webview, controller.signal);
  const child = spawn(bin("harness-desktop"), [], {
    cwd: dir, windowsHide: true, stdio: "inherit",
    env: { ...env, WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0" },
  });
  const pid = child.pid;
  const exited = once(child, "exit");
  const timer = setTimeout(() => controller.abort(), 30000);
  let browser;
  try {
    const ws = await Promise.race([address, exited.then(() => { throw Error("Tauri exited early"); })]);
    browser = await chromium.connectOverCDP(ws, { timeout: 15000 });
    const [context] = browser.contexts();
    const page = context.pages()[0] ?? await context.waitForEvent("page", { timeout: 15000 });
    await page.waitForURL(/^https?:\/\/tauri\.localhost\//);
    assert.ok(await page.evaluate(() => "__TAURI_INTERNALS__" in window));
    console.log("Tauri", pid, page.url());
    await drive(page);
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (pid && pid === child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    await browser?.close();
  }
}

const prompt = "Verify ledger " + dir.slice(-6);
const reply = "echo: " + prompt;
const capture = (page, name) => page.screenshot({ path: join(dir, name + ".png"), animations: "disabled" });
await launch("write", async page => {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(prompt);
  const start = page.getByRole("button", { name: "Start thread" });
  await start.click({ trial: true });
  assert.ok(await page.getByRole("radio", { name: "Gemini" }).isDisabled());
  await capture(page, "start");
  await start.click();
  await page.getByText(reply, { exact: true }).waitFor();
  await page.getByPlaceholder("Message the main agent").waitFor();
  await capture(page, "reply");
});
const threads = join(home, "threads");
const ids = await readdir(threads);
assert.equal(ids.length, 1);
const thread = join(threads, ids[0]);
const meta = await json(join(thread, "meta.json"));
assert.equal(meta.id, ids[0]);
const ledger = join(thread, "ledger.jsonl");
const raw = await readFile(ledger, "utf8");
const rows = raw.trimEnd().split("\n").map(line => JSON.parse(line));
rows.forEach((row, index) => assert.equal(row.seq, index + 1));
const user = rows.findIndex(({ event }) => event.type === "userMessage" && event.text === prompt);
assert.ok(user >= 0);
assert.ok(rows.slice(user + 1).some(({ event }) => event.type === "agentMessage" && event.text === reply));
assert.ok(rows.some(({ event }) => event.type === "turnEnded" && event.stopReason === "end_turn"));
assert.ok(!rows.some(({ event }) => event.type === "error"));
console.log("Ledger", meta.id, rows.length, "entries");
await launch("replay", async page => {
  await reopen(page);
  await page.getByPlaceholder("Message the main agent").waitFor();
  await capture(page, "restored");
});
assert.ok((await readFile(ledger, "utf8")).startsWith(raw));
console.log("PASS Tauri ledger replay");

// Terminate a real webview with one prompt accepted by the scripted adapter
// but still running, and a dependent instruction waiting behind it.
async function reopen(page) {
  const prior = page.getByText(reply, { exact: true });
  const button = page.getByRole("button", { name: meta.title, exact: true });
  await button.waitFor();
  if (!await prior.isVisible()) await button.click();
  await prior.waitFor();
}
const correction = "Only edit docs";
const inbox = join(thread, "waiting.json");
await launch("interrupted", async page => {
  await reopen(page);
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  await input.fill("wait");
  await input.press("Enter");
  await page.getByText("waiting", { exact: true }).first().waitFor();
  await input.fill(correction);
  await input.press("Control+Enter");
  await page.getByRole("button", { name: "Send now" }).waitFor();
  const state = await json(inbox);
  assert.deepEqual(state.claimed.map(row => row.text), ["wait"]);
  assert.deepEqual(state.pending.map(row => row.text), [correction]);
});

await launch("held", async page => {
  await reopen(page);
  await page.getByText(/Delivery unconfirmed/).first().click();
  const send = page.getByRole("button", { name: "Send now" });
  assert.ok(await send.isDisabled());
  assert.ok(!(await readFile(ledger, "utf8")).includes(correction));
  await capture(page, "held");
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await send.click();
  await page.getByText("echo: " + correction, { exact: true }).waitFor();
  await capture(page, "recovered");
});
const after = (await readFile(ledger, "utf8")).trimEnd().split("\n").map(line => JSON.parse(line).event);
assert.deepEqual(after.filter(e => e.type === "userMessage").map(e => e.text), [prompt, "wait", correction]);
console.log("PASS Tauri interrupted dispatch and explicit recovery");
