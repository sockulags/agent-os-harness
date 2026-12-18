import { recover } from "./recovery.mjs";

// Only the rehearsal workflow adds this module to the two disposable installers.
// Both the home path and the runner marker must match before a test can run.
async function exercise(version, home, phase) {
  const before = phase === "before";
  const project = home + "\\fixture";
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
  if (phase === "interrupt" || phase === "reopen")
    return recover(home + "\\recovery", phase === "reopen", call, wait, view);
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
    const picker = typeof navigator.mediaDevices?.getDisplayMedia === "function";
    const webm = typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("video/webm");
    return `Settings reported current version, no replay after restart. Window picker API ${picker}, WebM encoder ${webm}`;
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

async function rehearsal() {
  const call = (name,args = {}) => window.__TAURI_INTERNALS__.invoke(name,args);
  const home = import.meta.env.VITE_REHEARSAL_HOME;
  const version = import.meta.env.VITE_REHEARSAL_VERSION;
  if (!home || !version) return;
  const settings = await call("settings_page");
  if (settings.globalFile !== home + "\\settings.json") return;
  const phase = await call("preferences");
  if (!["before","after","interrupt","reopen"].includes(phase)) return;
  const report = text => call("save_preferences",{text});
  try {
    const before = phase === "before";
    await report("running " + phase);
    const result = await exercise(version,home,phase);
    await report("passed " + phase + " · " + result);
    if (before) {
      const buttons = document.querySelectorAll('[aria-label="Harness updates"] button');
      [...buttons].find(el => el.textContent.trim() === "Restart to update").click();
    }
  } catch (error) {
    await report("failed " + phase + " · " + String(error));
  }
}
void rehearsal();
