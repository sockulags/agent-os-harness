// Drives the real desktop app from an emulated iPhone: pairing, a thread, files, a restart of the
// computer's app and removal of the phone. It uses a profile of its own and no Tailscale.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, watch, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(join(process.env.APPDATA, "npm/node_modules/agent-video/package.json"));
const { chromium, devices } = require("playwright");
const bin = name => join(root, "target/debug", name + ".exe");
const output = resolve(process.argv[2] ?? "target/evidence");
await mkdir(output, { recursive: true });
const dir = await mkdtemp(join(output, "phone-"));
console.log("Evidence", dir);
const home = join(dir, "home");
await mkdir(home);
const env = { ...process.env, HARNESS_HOME: home };

const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
await new Promise(done => probe.close(done));
const address = "http://localhost:" + port;

await mkdir(join(dir, "claude"));
const providers = join(home, "providers.json");
await writeFile(providers, JSON.stringify([{
  id: "claude", command: bin("harness-fake-agent"), env: { FAKE_ACP_STATE: join(dir, "claude") },
}]));
await writeFile(join(home, "settings.json"), JSON.stringify({ updates: { endpoint: "" } }));
await writeFile(join(home, "remote.json"), JSON.stringify({ port, address }));
const probed = spawnSync(bin("harness"), ["probe", "claude", "--providers", providers, "--out", join(dir, "probe.md")],
  { env, cwd: dir, windowsHide: true, timeout: 60000, encoding: "utf8" });
assert.equal(probed.status, 0, probed.error?.message ?? probed.stderr);

async function endpoint(profile, signal) {
  for await (const event of watch(profile, { signal })) {
    if (!event.filename?.endsWith("DevToolsActivePort")) continue;
    const [debug, path] = (await readFile(join(profile, event.filename), "utf8")).trim().split(/\r?\n/);
    if (/^\d+$/.test(debug) && path?.startsWith("/devtools/browser/")) return `ws://127.0.0.1:${debug}${path}`;
  }
}

async function computer(name) {
  const profile = join(dir, name);
  const webview = join(profile, "EBWebView");
  await mkdir(webview, { recursive: true });
  const ws = endpoint(webview, AbortSignal.timeout(30000));
  const child = spawn(bin("harness-desktop"), [], {
    cwd: dir, windowsHide: true, stdio: "inherit",
    env: { ...env, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0" },
  });
  const exited = once(child, "exit");
  const browser = await chromium.connectOverCDP(await ws, { timeout: 15000 });
  const [context] = browser.contexts();
  const page = context.pages()[0] ?? await context.waitForEvent("page", { timeout: 15000 });
  await page.waitForURL(/^https?:\/\/tauri\.localhost\//);
  return { page, async stop() { child.kill(); await exited; await browser.close().catch(() => {}); } };
}

const shot = (page, name) => page.screenshot({ path: join(dir, name + ".png"), animations: "disabled" });
const answers = url => fetch(url).then(response => response.status, () => 0);
const safari = await chromium.launch();
let app = await computer("first");
try {
  assert.equal(await answers(address), 0, "off until the user turns it on");
  await app.page.getByRole("button", { name: "Open settings" }).click();
  await app.page.getByRole("button", { name: "Phone", exact: true }).click();
  await app.page.getByRole("button", { name: "Turn on phone access" }).click();
  await app.page.getByRole("button", { name: "Show QR code" }).click();
  const qr = app.page.getByRole("img", { name: "QR code that pairs a phone" });
  await qr.waitFor();
  assert.ok(await qr.evaluate(image => image.decode().then(() => image.naturalWidth > 0)), "the QR code draws");
  await shot(app.page, "computer-qr");
  // The picture holds a code nobody can read back here, so take a new one for the emulated phone.
  const { url } = await app.page.evaluate(() => window.__TAURI_INTERNALS__.invoke("remote_pair"));

  const context = await safari.newContext({ ...devices["iPhone 15"] });
  context.setDefaultTimeout(15000);
  const phone = await context.newPage();
  const problems = [];
  phone.on("pageerror", error => problems.push(String(error)));
  phone.on("console", line => {
    if (line.type() === "error" && /Content Security Policy/.test(line.text())) problems.push(line.text());
  });
  await phone.goto(url);
  await phone.getByText("Add Harness to your Home Screen").waitFor();
  await shot(phone, "phone-install");
  await phone.getByRole("button", { name: "Use this browser instead" }).click();
  const message = phone.getByRole("textbox", { name: "Message", exact: true });
  await message.waitFor();
  assert.ok(!phone.url().includes("pair="), "the code leaves the address");
  await app.page.getByRole("button", { name: "Remove iPhone" }).waitFor();
  await shot(phone, "phone-new");

  await message.fill("Hello from the phone");
  await phone.getByRole("button", { name: "Start thread" }).tap();
  await phone.getByText("echo: Hello from the phone", { exact: true }).waitFor();
  await shot(phone, "phone-thread");
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `the page is ${wide} pixels too wide`);

  const [chooser] = await Promise.all([
    phone.waitForEvent("filechooser"),
    phone.getByRole("button", { name: "Attach files" }).click(),
  ]);
  await chooser.setFiles(join(root, "apps/desktop/public/icon-180.png"));
  // Harness holds the message until the picture is uploaded.
  await phone.getByRole("button", { name: "Remove icon-180.png" }).waitFor();
  const reply = phone.getByRole("textbox", { name: "Message", exact: true });
  await reply.fill("With a picture");
  await reply.press("Enter");
  const picture = phone.locator('img[src^="/media?path="]').first();
  await picture.waitFor();
  assert.ok(await picture.evaluate(image => image.decode().then(() => image.naturalWidth > 0)), "the picture loads");
  await phone.getByText(/echo: With a picture/).first().waitFor();

  await phone.getByRole("button", { name: "Show threads" }).tap();
  await phone.getByRole("navigation", { name: "Threads" }).waitFor();
  await shot(phone, "phone-threads");
  await phone.getByRole("button", { name: "Open settings" }).tap();
  await phone.getByRole("button", { name: "General", exact: true }).waitFor();
  assert.equal(await phone.getByRole("button", { name: "Phone", exact: true }).count(), 0);
  await shot(phone, "phone-settings");
  await phone.getByRole("button", { name: "Close settings" }).tap();
  console.log("PASS pairing, thread, picture and settings");

  await app.stop();
  await phone.getByText(/^Reconnecting/).waitFor();
  await shot(phone, "phone-away");
  app = await computer("second");
  await phone.getByText(/^Reconnecting/).waitFor({ state: "detached", timeout: 20000 });
  await reply.fill("After the restart");
  await reply.press("Enter");
  await phone.getByText("echo: After the restart", { exact: true }).waitFor();
  console.log("PASS the phone returns after the app restarted");

  const [device] = (await app.page.evaluate(() => window.__TAURI_INTERNALS__.invoke("remote_status"))).devices;
  assert.equal(device.name, "iPhone");
  await app.page.evaluate(id => window.__TAURI_INTERNALS__.invoke("remote_forget", { id }), device.id);
  await phone.getByText("Pair this phone").waitFor({ timeout: 25000 });
  assert.equal(await phone.evaluate(() => fetch("/api/session", { headers: { "x-harness": localStorage.getItem("harness.remote.proof") } }).then(response => response.status)), 401);
  await app.page.evaluate(() => window.__TAURI_INTERNALS__.invoke("remote_enable", { enabled: false }));
  assert.equal(await answers(address), 0, "off again");
  assert.deepEqual(problems, []);
  console.log("PASS removal and turning off");
} catch (error) {
  for (const page of safari.contexts().flatMap(context => context.pages())) {
    await shot(page, "failed");
    console.log(await page.locator("body").ariaSnapshot());
  }
  throw error;
} finally {
  await app.stop();
  await safari.close();
}
