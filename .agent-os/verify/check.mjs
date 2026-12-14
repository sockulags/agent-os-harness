import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import login from "./login.mjs";

const require = createRequire(join(process.env.APPDATA, "npm/node_modules/agent-video/package.json"));
const { chromium } = require("playwright");
const root = process.cwd().replaceAll("\\", "/");
const evidence = resolve(process.argv[2] ?? "target/evidence");
const template = await readFile(new URL("video.yaml", import.meta.url), "utf8");
const url = new URL(template.match(/^url: &thread (.+)$/m)[1]);
const key = "harness.thread." + url.searchParams.get("thread") + ".bookmarks";
await mkdir(join(evidence, "video"), { recursive: true });
await writeFile(join(evidence, "video/run.yaml"), template
  .replace("cwd: .", "cwd: " + JSON.stringify(root))
  .replace("module: ./login.mjs", "module: " + JSON.stringify(root + "/.agent-os/verify/login.mjs")));

const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", url.hostname,
  "--port", url.port, "--strictPort"], { cwd: "apps/desktop", stdio: ["ignore", "pipe", "inherit"] });
const pid = server.pid;
let browser;
try {
  await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(Error("Vite startup timed out")), 30000);
    let log = "";
    server.once("error", reject);
    server.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Vite stopped: " + log));
    });
    server.stdout.on("data", chunk => {
      log += stripVTControlCharacters(chunk.toString());
      if (log.includes(url.origin)) {
        clearTimeout(timer);
        accept();
      }
    });
  });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", error => console.error(error.message));
  await login({ page, url: url.href, with: { user: "preview" } });
  assert.equal(server.exitCode, null);
  console.log("Ready", pid, root, page.url());
  const reply = page.locator('[data-thread-entry="result"]');
  const button = reply.getByRole("button", { name: "Bookmark message" }).last();
  const saved = reply.getByRole("button", { name: "Remove bookmark" });
  async function capture(name) {
    const { x, y, width, height } = await reply.boundingBox();
    const clip = { x: x - 16, y: y - 8, width: width + 32, height: height + 16 };
    await page.screenshot({ path: join(evidence, name + ".png"), clip, animations: "disabled" });
  }
  await button.hover();
  await capture("bookmark-action");
  await button.click();
  await saved.waitFor();
  const read = () => page.evaluate(k => localStorage.getItem(k), key);
  const id = await read();
  assert.ok(id);
  await page.reload();
  await saved.waitFor();
  assert.equal(await saved.getAttribute("aria-pressed"), "true");
  assert.equal(await read(), id);
  await saved.scrollIntoViewIfNeeded();
  await capture("bookmark-restored");
  console.log(key, id, "restored");
  await page.setViewportSize({ width: 400, height: 800 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const action = name => page.getByRole("button", { name, exact: true });
  const latest = action("Latest");
  const conversation = await action("Refuse").evaluateHandle(button => {
    for (let parent = button.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight && getComputedStyle(parent).overflowY === "auto") return parent;
    }
    throw Error("Expected a scrolling conversation");
  });
  await conversation.evaluate(list => { list.scrollTop = 0; });
  await latest.waitFor();
  await action("Refuse").evaluate(button => button.scrollIntoView({ block: "end" }));
  const jump = await latest.boundingBox();
  assert.ok(jump);
  for (const name of ["Allow", "Refuse", "Decide later"]) {
    const reachable = await action(name).evaluate((button, jump) => {
      const box = button.getBoundingClientRect();
      const separate = box.bottom <= jump.y || box.top >= jump.y + jump.height ||
        box.right <= jump.x || box.left >= jump.x + jump.width;
      return separate && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }, jump);
    assert.ok(reachable, name + " must remain clickable beside Latest");
  }
  await latest.click();
  await latest.waitFor({ state: "hidden" });
  assert.ok(await conversation.evaluate(list => list.scrollHeight - list.clientHeight - list.scrollTop < 1));
  console.log("Approval actions reachable and Latest returned to the bottom");
} finally {
  if (pid && pid === server.pid && server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
    console.log("Stopped", pid);
  }
  await browser?.close();
}
