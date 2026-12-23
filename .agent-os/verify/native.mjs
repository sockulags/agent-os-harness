// Starts, replays and interrupts a thread in the real app, and checks what is on disk.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { launch as start, profile } from "./app.mjs";

const work = await profile("native", { agents: ["claude", "codex", "gemini"], env: { gemini: { FAKE_ACP_SIGNED_OUT: "1" } } });
const { dir, home } = work;
const json = async file => JSON.parse(await readFile(file, "utf8"));
for (const { provider, status } of work.providers) {
  console.log("Scripted", provider, status);
  assert.equal(status, provider === "gemini" ? "notSignedIn" : "ready");
}

async function launch(name, drive) {
  const app = await start(work, name);
  try {
    await drive(app.page);
  } catch (error) {
    await capture(app.page, name + "-failed");
    console.log(await app.page.locator("body").ariaSnapshot());
    throw error;
  } finally {
    await app.kill();
  }
}

const prompt = "Verify ledger " + dir.slice(-6);
const reply = "echo: " + prompt;
const capture = (page, name) => page.screenshot({ path: join(dir, name + ".png"), animations: "disabled" });
await launch("write", async page => {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(prompt);
  const start = page.getByRole("button", { name: "Start thread" });
  await start.click({ trial: true });
  await page.getByRole("button", { name: "Model", exact: true }).click();
  await page.getByRole("group", { name: "Gemini" }).getByText("Not available").waitFor();
  await capture(page, "start");
  await page.keyboard.press("Escape");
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
  await page.getByText(/May already have been sent/).first().click();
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
process.exit();
