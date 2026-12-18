// Drive the installed WebView2 app only on the disposable Windows rehearsal runner.
// The application has no test bridge. A local debugging port lives for this run only.
import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import {join} from "node:path";
import {randomInt} from "node:crypto";

async function exercise(version, project, before) {
  const wait = async (label, check) => {
    for (let i = 0; i < 250; i++) {
      const result = await check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 120));
    }
    throw Error("Timed out waiting for " + label + ": " + document.body.innerText.slice(-400));
  };
  const button = name => [...document.querySelectorAll('[aria-label="Harness updates"] button')]
    .find(el => el.textContent.trim() === name && !el.disabled);
  const call = (name, args = {}) => window.__TAURI_INTERNALS__.invoke(name, args);
  const view = async id => (await call("thread_view", {id, previous:null})).view;
  const settings = await wait("settings", () => document.querySelector('[aria-label="Open settings"]'));
  settings.click();
  await wait("version", () => document.querySelector('[aria-label="Harness updates"] h3 span')?.textContent === (before ? "0.0.0" : version));
  (await wait("update button", () => button("Check for updates"))).click();
  if (!before) {
    await wait("current build", () => document.body.innerText.includes("Harness is up to date."));
    const rows = await call("list_threads", {changed:null});
    const old = rows.find(row => row.meta.title === "say baseline");
    if (!old || rows.some(row => row.status === "running")) throw Error("Unexpected state after restart");
    const previous = await view(old.meta.id);
    if (previous.queued.length || previous.items.filter(x => x.type === "agent" && x.text === "once").length !== 1)
      throw Error("Wrong recovered queue");
    return "Settings reported current version, no replay after restart";
  }
  const start = message => call("start_thread", {provider:"codex", project, message, attachments:[],
    choice:{trust:"standard",model:null,thoughtLevel:null}});
  const id = await start("say baseline");
  await wait("initial reply", async () => (await view(id)).items.some(x => x.type === "agent" && x.text === "baseline") && !(await view(id)).turnRunning);
  const busy = await start("wait");
  const sibling = await start("wait");
  await wait("isolated checkout", async () => (await view(sibling)).isolatedWorktree);
  const send = message => call("send_message", {id,message,attachments:[],other:false});
  await send("say withdrawn");
  const pending = await view(id);
  if (!pending.waitingForCheckout) throw Error("Missing checkout wait");
  const back = await call("unqueue_message", {id,index:0,revision:pending.queueRevision});
  if (back?.text !== "say withdrawn") throw Error("Failed to withdraw");
  await wait("withdrawal", async () => !(await view(id)).waitingForCheckout);
  await send("say once");
  await wait("ready", () => button("Restart to update"));
  if (!document.body.innerText.includes("Harness " + version + " is ready to install.")) throw Error("Wrong update offered");
  button("Restart to update").click();
  await wait("restart protection", () => document.body.innerText.includes("Work is still running or queued"));
  await call("stop_thread", {id:busy});
  const done = await wait("deferred delivery", async () => {
    const current = await view(id);
    return !current.turnRunning && current.items.some(x => x.type === "agent" && x.text === "once") && current;
  });
  if (done.items.some(x => x.text?.includes("withdrawn")) || !(await view(sibling)).turnRunning)
    throw Error("Parallel threads interfered");
  await call("stop_thread", {id:sibling});
  await wait("release", async () => !(await view(sibling)).turnRunning);
  return "Two isolated checkouts, safe restart refusal, withdrawal, deferred delivery and independent stop passed";
}

async function run() {
  const {APP, VERSION, HARNESS_HOME, GITHUB_ACTIONS} = process.env;
  if (!APP || !VERSION || !HARNESS_HOME || !GITHUB_ACTIONS || process.platform !== "win32") throw Error("Run in Windows rehearsal");
  const before = process.argv[2] === "before";
  const port = randomInt(20000, 45000);
  const child = spawn(APP, [], {env:{...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port=" + port,
    WEBVIEW2_USER_DATA_FOLDER:join(HARNESS_HOME,"profile-" + port)}});
  let ws;
  try {
    let target;
    for (let i = 0; i < 120 && !target; i++) {
      await delay(250);
      const pages = await fetch("http://127.0.0.1:" + port + "/json/list").then(r => r.json()).catch(() => []);
      target = pages.find(p => p.type === "page" && /^https?:\/\/tauri\.localhost\//.test(p.url));
    }
    if (!target) throw Error("Installed app did not open its webview");
    ws = new WebSocket(target.webSocketDebuggerUrl);
    const result = await new Promise((resolve,reject) => {
      ws.onopen = () => ws.send(JSON.stringify({id:1,method:"Runtime.evaluate",params:{
        expression:"("+exercise.toString()+")("+[VERSION,join(HARNESS_HOME,"fixture"),before].map(x => JSON.stringify(x)).join(",")+")",
        awaitPromise:true,returnByValue:true}}));
      ws.onmessage = event => {
        const {id,result,error} = JSON.parse(event.data);
        if (id !== 1) return;
        if (error || result.exceptionDetails) reject(Error(JSON.stringify(error || result.exceptionDetails)));
        else resolve(result.result.value);
      };
      ws.onclose = () => reject(Error("Unexpected window close"));
      ws.onerror = () => reject(Error("Debug connection failed"));
    });
    console.log(result);
    if (before) {
      ws.send(JSON.stringify({id:2,method:"Runtime.evaluate",params:{expression:
        `[...document.querySelectorAll('[aria-label="Harness updates"] button')].find(x => x.textContent.trim() === "Restart to update").click()`}}));
      while (child.exitCode === null) await delay(250);
      if (child.exitCode !== 0) throw Error("Updater exited " + child.exitCode);
    }
  } finally {
    ws?.close();
    if (child.exitCode === null) child.kill();
  }
}
const timer = setTimeout(() => { throw Error("Windows app timed out"); }, 150000);
try { await run(); } finally { clearTimeout(timer); }
