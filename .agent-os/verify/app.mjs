// Starts the real app with scripted agents and a profile of its own, for the checks beside this
// file. On Windows the checks drive the app's own window. Elsewhere WebView2 is missing, so they
// drive the same page and the same app through a browser, the way a paired phone does.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, openSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const windows = process.platform === "win32";
const source = process.env.PLAYWRIGHT_ROOT ?? join(process.env.APPDATA ?? "", "npm/node_modules/agent-video");
const { chromium, devices } = createRequire(join(source, "package.json"))("playwright");
export { chromium, devices };

const exe = windows ? ".exe" : "";
export const bin = name => join(root, "target/debug", name + exe);
const secret = text => createHash("sha256").update(text).digest("hex");

export const create = (name, text) => `Create a file named ${name} containing exactly the text: ${text}`;
export const tool = (name, args) => `Quietly: Call the tool ${name} of the MCP server named harness with arguments ${JSON.stringify(args)}`;

/** A port for an app that starts later. It is below those the system hands out by itself, or another
 * check's app could be given the same one in between. */
export async function freePort() {
  for (;;) {
    const port = randomInt(20000, 32000);
    const probe = createServer().listen(port, "127.0.0.1");
    const free = await once(probe, "listening").then(() => true, () => false);
    if (!free) continue;
    await new Promise(done => probe.close(done));
    return port;
  }
}

/** A folder for one check: its home, its scripted agents and its answers from GitHub.
 * `scripts` says what an agent does when a message contains something, and `hears` what the model
 * in Hands-free makes of what is said (see fake-claude.rs). */
export async function profile(name, { agents = ["claude", "codex"], scripts = [], env: own = {}, remote, settings = {}, hears } = {}) {
  const output = resolve(process.argv[2] ?? join(root, "target/evidence"));
  await mkdir(output, { recursive: true });
  const dir = await mkdtemp(join(output, name + "-"));
  console.log("Evidence", dir);
  const home = join(dir, "home");
  const programs = join(dir, "bin");
  await mkdir(home);
  await mkdir(programs);
  await copyFile(bin("harness-fake-gh"), join(programs, "gh" + exe));
  const answers = join(dir, "github.json");
  await writeFile(answers, "[]");
  const path = Object.keys(process.env).find(key => key.toUpperCase() === "PATH") ?? "PATH";
  const env = { ...process.env, HARNESS_HOME: home, FAKE_GH: answers, [path]: programs + delimiter + process.env[path] };
  if (hears) {
    await copyFile(bin("harness-fake-claude"), join(programs, "claude" + exe));
    env.FAKE_CLAUDE = join(dir, "hears.json");
    await writeFile(env.FAKE_CLAUDE, JSON.stringify(hears));
  }
  const providers = join(home, "providers.json");
  const script = rules => writeFile(providers, JSON.stringify(agents.map(id => ({
    id, command: bin("harness-fake-agent"), env: { FAKE_ACP_STATE: join(dir, id), FAKE_ACP_SCRIPTS: JSON.stringify(rules), ...own[id] },
  }))));
  await script(scripts);
  for (const id of agents) await mkdir(join(dir, id));
  await writeFile(join(home, "settings.json"), JSON.stringify({ updates: { endpoint: "" }, ...settings }));
  const port = await freePort();
  const device = { id: "check", name: "Check", pairedAt: 1, seenAt: 1, keyHash: secret("key"), proofHash: secret("proof") };
  await writeFile(join(home, "remote.json"), JSON.stringify(remote?.(port, device) ?? {
    enabled: !windows, port, address: "http://localhost:" + port, devices: [device],
  }));
  const probed = spawnSync(bin("harness"), ["probe", ...agents, "--providers", providers, "--out", join(dir, "probe.md")],
    { env, cwd: dir, windowsHide: true, timeout: 120000, encoding: "utf8" });
  assert.equal(probed.status, 0, probed.error?.message ?? probed.stderr);
  return {
    dir, home, env, providers: JSON.parse(await readFile(join(home, "probe/latest.json"), "utf8")).providers, port, address: "http://localhost:" + port,
    /** Replaces what the agents do. It takes effect when the app starts. */
    script,
    github: rules => writeFile(answers, JSON.stringify(rules)),
    asked: async () => (await readFile(answers + ".log", "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line)),
  };
}

const soon = () => new Promise(done => setTimeout(done, 50));

/** Tries until there is an answer. What it was waiting for is in the error. */
async function until(what, attempt, seconds = 30) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const answer = await attempt();
    if (answer) return answer;
    if (Date.now() > end) throw Error(`Waited ${seconds} seconds for ${what}`);
    await soon();
  }
}

/** Where the window answers. The file is there before its contents are. */
async function endpoint(folder) {
  const text = await readFile(join(folder, "DevToolsActivePort"), "utf8").catch(() => "");
  const [port, path] = text.trim().split(/\r?\n/);
  return /^\d+$/.test(port) && path?.startsWith("/devtools/browser/") && `ws://127.0.0.1:${port}${path}`;
}

/** Starts the app. What the page has saved is there again the next time. `page` is its window, `kill` ends it the way a crash does. */
export async function launch({ dir, env, address }, name) {
  const start = extra => {
    const output = openSync(join(dir, name + ".log"), "a");
    let child;
    try {
      child = spawn(bin("harness-desktop"), [], { cwd: dir, windowsHide: true, stdio: ["ignore", output, output], env: { ...env, ...extra } });
    } finally {
      closeSync(output);
    }
    const exited = once(child, "exit");
    return { child, exited, early: exited.then(() => { throw Error("The app exited early"); }) };
  };
  const app = windows ? await inWindow(start, join(dir, "window")) : await inBrowser(start, address, join(dir, "window"));
  app.page.setDefaultTimeout(15000);
  app.page.on("pageerror", error => app.problems.push(String(error)));
  return app;
}

async function inWindow(start, folder) {
  const webview = join(folder, "EBWebView");
  await mkdir(webview, { recursive: true });
  await rm(join(webview, "DevToolsActivePort"), { force: true });
  const { child, exited, early } = start({
    WEBVIEW2_USER_DATA_FOLDER: folder, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0",
  });
  early.catch(() => {});
  const kill = async () => {
    child.kill();
    await exited;
    // WebView2 saves on its own way out, also when the app is ended from outside. It holds this file until then.
    await until("WebView2 to close", () => !existsSync(join(webview, "lockfile")));
  };
  try {
    const address = await Promise.race([until("the window", () => endpoint(webview)), early]);
    const browser = await chromium.connectOverCDP(address, { timeout: 15000 });
    const [context] = browser.contexts();
    const page = context.pages()[0] ?? await context.waitForEvent("page", { timeout: 15000 });
    await page.waitForURL(/^https?:\/\/tauri\.localhost\//);
    assert.ok(await page.evaluate(() => "__TAURI_INTERNALS__" in window));
    return { page, child, problems: [], kill };
  } catch (error) {
    await kill();
    throw error;
  }
}

let screen;
async function display() {
  if (process.env.DISPLAY) return process.env.DISPLAY;
  if (!screen) {
    const child = spawn("Xvfb", ["-displayfd", "1", "-screen", "0", "1280x900x24"], { stdio: ["ignore", "pipe", "ignore"] });
    const [number] = await once(child.stdout, "data");
    child.unref();
    child.stdout.unref();
    process.on("exit", () => child.kill());
    screen = ":" + String(number).trim();
  }
  return screen;
}

async function inBrowser(start, address, folder) {
  const { child, exited, early } = start({ DISPLAY: await display(), DBUS_SESSION_BUS_ADDRESS: "disabled:" });
  early.catch(() => {});
  let context;
  const kill = async () => {
    child.kill("SIGKILL");
    await Promise.all([exited, context?.close()]);
  };
  try {
    await Promise.race([until("the page", () => fetch(address).then(() => true, () => false)), early]);
    context = await chromium.launchPersistentContext(folder, { viewport: { width: 1100, height: 760 } });
    await context.addCookies([{ name: "harness_device", value: "key", url: address, httpOnly: true, sameSite: "Strict" }]);
    await context.addInitScript(() => localStorage.setItem("harness.remote.proof", "proof"));
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(address);
    return { page, child, problems: [], kill };
  } catch (error) {
    await kill();
    throw error;
  }
}

/** Asks the app directly, for what the check needs but does not test. */
export async function call(page, name, args = {}) {
  const answer = await page.evaluate(async ([name, args]) => {
    if ("__TAURI_INTERNALS__" in window) return window.__TAURI_INTERNALS__.invoke(name, args).then(value => ({ value }), error => ({ error }));
    const response = await fetch("/api/call/" + name, { method: "POST", body: JSON.stringify(args), headers: { "content-type": "application/json", "x-harness": "proof" } });
    const value = await response.json();
    return response.ok ? { value } : { error: value };
  }, [name, args]);
  if (answer.error !== undefined) throw Error(name + ": " + JSON.stringify(answer.error));
  return answer.value;
}

/** A Git project with one commit, whose remote only the answers from `github` know. */
export async function project(dir, name = "shop") {
  const folder = join(dir, name);
  await mkdir(folder);
  const git = (...args) => {
    const done = spawnSync("git", ["-c", "user.name=Check", "-c", "user.email=check@example.invalid", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args],
      { cwd: folder, encoding: "utf8", windowsHide: true });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  await writeFile(join(folder, "price.txt"), "price: 10\ncurrency: SEK\n");
  git("add", ".");
  git("commit", "-qm", "Start");
  git("remote", "add", "origin", "https://github.com/example/shop.git");
  return { folder, git };
}
