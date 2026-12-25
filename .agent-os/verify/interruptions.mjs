// The real app is killed, suspended and cut off from its agents and the network. Each thread must
// say what happened and offer one way on, and nothing may be lost or done twice.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, launch, profile, project, windows } from "./app.mjs";

const work = await profile("interruptions", {
  scripts: [
    { contains: "Continue where you stopped", reply: "say Going on" },
    { contains: "Is anyone there", exists: "back.txt", reply: "say Here now" },
    { contains: "Is anyone there", reply: "silence" },
  ],
});
const { folder } = await project(work.dir);
let app = await launch(work, "first");
const thread = () => app.page.locator("main").first();
const button = (name, within = app.page) => within.getByRole("button", { name, exact: true });
const shot = name => app.page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const start = (message, trust = "standard") => call(app.page, "start_thread", {
  provider: "claude", project: folder, message, attachments: [], choice: { trust, model: null, thoughtLevel: null },
});
const view = async id => (await call(app.page, "thread_view", { id, previous: null })).view;
// A thread that stopped or asks is a card on the start page, and a row in the sidebar elsewhere.
const open = name => button(name).or(app.page.getByTitle("Open the thread").filter({ hasText: name })).first().click();

async function until(what, check) {
  for (let tries = 0; tries < 200; tries++) {
    if (await check()) return;
    await new Promise(done => setTimeout(done, 50));
  }
  throw new Error("Never: " + what);
}
const settled = id => until("the turn ends", async () => !(await view(id)).turnRunning);
const count = async text => (await thread().innerText()).split(text).length - 1;

function agents() {
  // Only agents of this run: they carry its folder in their environment or on their command line.
  const mine = app.child.pid;
  if (windows) execFileSync("powershell", ["-NoProfile", "-Command",
    `Get-CimInstance Win32_Process -Filter "ParentProcessId=${mine} AND Name='harness-fake-agent.exe'" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`]);
  else execFileSync("pkill", ["-KILL", "-P", String(mine), "-f", "harness-fake-agent"]);
}

try {
  // Killed in the middle of an answer, with a message behind it and a question open.
  const writing = await start("say Halfway there\nwait");
  await until("the words are saved", () => readFile(join(work.home, "threads", writing, "unsaved-words.json"), "utf8")
    .then(text => text.includes("Halfway"), () => false));
  await app.kill();
  app = await launch(work, "crash");
  await open("say Halfway there");
  await thread().getByText("Harness closed before the agent was done.").waitFor();
  // The words are in the message and in the agent's own answer.
  assert.equal((await view(writing)).items.filter(item => item.type === "agent" && item.text.includes("Halfway there")).length, 1);
  assert.equal((await view(writing)).uncertain, undefined, "the message is known to have arrived");
  await shot("closed-while-writing");
  await button("Continue").click();
  await thread().getByText("Going on", { exact: true }).waitFor();
  await settled(writing);
  assert.equal(await count("Harness closed before the agent was done"), 0);
  console.log("PASS closed while the agent wrote");

  const asking = await start("say Question first\nCreate a file named x.txt containing exactly the text: hi", "ask");
  await until("the agent asks", async () => (await view(asking)).items.some(item => item.type === "card"));
  const behind = await start("say First of two\nwait");
  await until("it works", async () => JSON.stringify(await call(app.page, "thread_live", { id: behind })).includes("First"));
  await call(app.page, "send_message", { id: behind, message: "say Second of two", attachments: [], other: true });
  await until("it waits", async () => (await view(behind)).queued.length === 1);
  await app.kill();
  app = await launch(work, "question");
  await open("say Question first");
  await thread().getByText(/The agent was waiting for your answer/).waitFor();
  assert.equal(await button("Allow").count(), 0);
  await assert.rejects(readFile(join((await view(asking)).meta.project, "x.txt")), "an unanswered question is no yes");
  await shot("closed-while-asking");
  await open("say First of two");
  await thread().getByText(/Send the waiting message to go on/).waitFor();
  assert.deepEqual((await view(behind)).queued, ["say Second of two"], "nothing is sent by itself");
  await shot("closed-with-a-waiting-message");
  await button("Send now").click();
  await until("it is answered", async () => (await view(behind)).items.some(item => item.type === "agent" && item.text.includes("Second of two")));
  await settled(behind);
  const sent = (await view(behind)).items.filter(item => item.type === "user").map(item => item.text);
  assert.deepEqual(sent, ["say First of two\nwait", "say Second of two"], "each message is there once");
  console.log("PASS closed with an open question and a waiting message");

  // Closed before the agent said anything: Harness cannot know whether the message arrived.
  const silent = await start("Is anyone there?");
  await until("it runs", async () => (await view(silent)).items.length > 0);
  await app.kill();
  app = await launch(work, "silent");
  await writeFile(join((await view(silent)).meta.project, "back.txt"), "");
  await open("Is anyone there?");
  await thread().getByText(/The agent never answered this message/).waitFor();
  await shot("closed-before-an-answer");
  await button("Send again").click();
  await thread().getByText("Here now", { exact: true }).waitFor();
  await settled(silent);
  assert.equal((await view(silent)).uncertain, undefined);
  console.log("PASS closed before the agent answered");

  // The agent's own program dies.
  const dying = await start("say Agent dies\nwait");
  await until("it works", async () => JSON.stringify(await call(app.page, "thread_live", { id: dying })).includes("Agent"));
  await open("say Agent dies");
  agents();
  await thread().getByText(/The agent stopped before it was done/).waitFor();
  await shot("agent-died");
  await button("Continue").click();
  await thread().getByText("Going on", { exact: true }).waitFor();
  await settled(dying);
  console.log("PASS the agent died");

  // No network, first at once and then halfway.
  const offline = await start("fail API Error: Unable to connect to API (ENOTFOUND)");
  await settled(offline);
  await open("fail API Error: Unable to connect to API (ENOTFOUND)");
  await thread().getByText(/could not reach its service\. Check the internet connection/).waitFor();
  await shot("offline");
  await button("Try again").click();
  await until("it was sent again", async () => (await view(offline)).items.filter(item => item.type === "user").length === 2);
  await settled(offline);
  console.log("PASS no network");

  // The computer sleeps during a turn and wakes up again.
  if (!windows) {
    const asleep = await start("say Before sleep\nwait");
    await until("it works", async () => JSON.stringify(await call(app.page, "thread_live", { id: asleep })).includes("Before"));
    process.kill(app.child.pid, "SIGSTOP");
    await new Promise(done => setTimeout(done, 3000));
    process.kill(app.child.pid, "SIGCONT");
    await open("say Before sleep");
    assert.equal((await view(asleep)).turnRunning, true);
    await call(app.page, "stop_turn", { id: asleep });
    await settled(asleep);
    console.log("PASS sleep and wake");
  }
  assert.deepEqual(app.problems, []);
  console.log("Evidence", work.dir);
} catch (error) {
  await shot("failed").catch(() => {});
  throw error;
} finally {
  await app.kill();
}
